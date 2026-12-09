-- Phase 11a: the core pages (Overview, Cases, Case Detail, Approvals,
-- Analytics) read and write Supabase directly.
--
-- 1. Case numbers are assigned by the database (KL-<year>-<0001>, per
--    organization and year), so two people creating cases at once never
--    collide and nobody can pick a misleading number by accident. An explicit
--    number (for imported matters) is still accepted.
-- 2. public.case_list: one row per case with client, lead attorney and
--    vehicle, for listing and search. security_invoker, so the caller's RLS
--    applies to every table it reads.
-- 3. Matter changes (cases, vehicles, tasks, timeline events) are written to
--    the append-only activity log with the caller as actor.
-- 4. Changing a matter's tasks, timeline or vehicle bumps the case's
--    updated_at, so "recently updated" lists reflect real activity.

-- ---------------------------------------------------------------------------
-- 1. Case numbers
-- ---------------------------------------------------------------------------
create table private.case_number_counters (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  year            int  not null,
  last_value      int  not null,
  primary key (organization_id, year)
);
alter table private.case_number_counters enable row level security;
-- no policies and no grants: only the trigger below (security definer) uses it

create or replace function private.assign_case_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  yr int := extract(year from coalesce(new.intake_date, current_date))::int;
  n  int;
begin
  if new.case_number is null or btrim(new.case_number) = '' then
    insert into private.case_number_counters as c (organization_id, year, last_value)
    values (new.organization_id, yr, 1)
    on conflict (organization_id, year) do update set last_value = c.last_value + 1
    returning last_value into n;
    new.case_number := 'KL-' || yr || '-' || lpad(n::text, 4, '0');
  else
    new.case_number := btrim(new.case_number);
  end if;
  if new.intake_date is null then
    new.intake_date := current_date;
  end if;
  return new;
end;
$$;

-- "0" sorts first, so the number exists before the other before-insert triggers run.
create trigger cases_0_number before insert on public.cases
  for each row execute function private.assign_case_number();

-- ---------------------------------------------------------------------------
-- 2. Case list view
-- ---------------------------------------------------------------------------
create view public.case_list
with (security_invoker = true)
as
select
  c.id,
  c.organization_id,
  c.case_number,
  c.title,
  c.case_type,
  c.status,
  c.priority,
  c.jurisdiction,
  c.intake_date,
  c.created_at,
  c.updated_at,
  c.client_id,
  c.lead_attorney_id,
  coalesce(cl.display_name, c.client_name) as client_name,
  p.full_name                              as attorney_name,
  nullif(btrim(concat_ws(' ', v.year::text, v.make, v.model)), '') as vehicle,
  v.vin
from public.cases c
left join public.clients  cl on cl.id = c.client_id
left join public.profiles p  on p.id  = c.lead_attorney_id
left join lateral (
  select vv.year, vv.make, vv.model, vv.vin
  from public.vehicles vv
  where vv.case_id = c.id
  order by vv.created_at
  limit 1
) v on true;

revoke all on public.case_list from anon, public;
grant select on public.case_list to authenticated;

-- ---------------------------------------------------------------------------
-- 3 + 4. Matter audit trail and case activity timestamp
-- ---------------------------------------------------------------------------
create or replace function private.touch_case(target_case uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.cases set updated_at = now()
  where id = target_case and updated_at < now();
$$;

create or replace function private.log_case_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed text[] := '{}';
begin
  if tg_op = 'INSERT' then
    perform private.write_team_log(new.organization_id, new.id, 'case.created', 'case', new.id,
      jsonb_build_object('case_number', new.case_number, 'case_type', new.case_type));
  elsif tg_op = 'DELETE' then
    -- the case row is gone, so the entry belongs to the organization only
    perform private.write_team_log(old.organization_id, null, 'case.deleted', 'case', old.id,
      jsonb_build_object('case_number', old.case_number));
  else
    if new.status           is distinct from old.status           then changed := array_append(changed, 'status'); end if;
    if new.priority         is distinct from old.priority         then changed := array_append(changed, 'priority'); end if;
    if new.case_type        is distinct from old.case_type        then changed := array_append(changed, 'case_type'); end if;
    if new.lead_attorney_id is distinct from old.lead_attorney_id then changed := array_append(changed, 'lead_attorney'); end if;
    if new.jurisdiction     is distinct from old.jurisdiction     then changed := array_append(changed, 'jurisdiction'); end if;
    if new.description      is distinct from old.description      then changed := array_append(changed, 'description'); end if;
    if new.title            is distinct from old.title            then changed := array_append(changed, 'title'); end if;
    if new.client_id        is distinct from old.client_id        then changed := array_append(changed, 'client'); end if;
    if new.department_id    is distinct from old.department_id    then changed := array_append(changed, 'department'); end if;
    if cardinality(changed) > 0 then
      perform private.write_team_log(new.organization_id, new.id, 'case.updated', 'case', new.id,
        jsonb_build_object('fields', to_jsonb(changed),
                           'from_status', case when 'status' = any(changed) then old.status end,
                           'to_status',   case when 'status' = any(changed) then new.status end));
    end if;
  end if;
  return null;
end;
$$;

create trigger cases_audit after insert or update or delete on public.cases
  for each row execute function private.log_case_change();

-- Tasks, timeline events and vehicles: one function, the table decides the names.
create or replace function private.log_matter_record_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r      record := case when tg_op = 'DELETE' then old else new end;
  noun   text   := case tg_table_name when 'tasks' then 'task' when 'case_events' then 'event' else 'vehicle' end;
  label  text;
  det    jsonb;
begin
  if tg_table_name = 'tasks' then
    label := r.title;
    det := jsonb_build_object('title', r.title, 'status', r.status);
    if tg_op = 'UPDATE' then
      if new.status is not distinct from old.status and new.title is not distinct from old.title
         and new.priority is not distinct from old.priority and new.due_date is not distinct from old.due_date
         and new.assignee_id is not distinct from old.assignee_id and new.description is not distinct from old.description then
        return null;
      end if;
      det := det || jsonb_build_object('from_status', old.status);
    end if;
  elsif tg_table_name = 'case_events' then
    det := jsonb_build_object('title', r.title, 'event_date', r.event_date, 'event_type', r.event_type);
  else
    det := jsonb_build_object('vehicle', nullif(btrim(concat_ws(' ', r.year::text, r.make, r.model)), ''));
  end if;

  if r.case_id is not null then
    perform private.touch_case(r.case_id);
  end if;
  perform private.write_team_log(r.organization_id, r.case_id,
    noun || case tg_op when 'INSERT' then '.created' when 'UPDATE' then '.updated' else '.deleted' end,
    noun, r.id, det);
  return null;
end;
$$;

create trigger tasks_audit after insert or update or delete on public.tasks
  for each row execute function private.log_matter_record_change();
create trigger case_events_audit after insert or update or delete on public.case_events
  for each row execute function private.log_matter_record_change();
create trigger vehicles_audit after insert or update or delete on public.vehicles
  for each row execute function private.log_matter_record_change();

revoke all on function
  private.assign_case_number(),
  private.touch_case(uuid),
  private.log_case_change(),
  private.log_matter_record_change()
from public, anon, authenticated;
