-- Phase 8: Salesforce.
--
-- The integration itself (OAuth, API calls) lives in the `salesforce` Edge
-- Function and the shared worker. This migration adds what it needs:
--
-- 1. Permissions crm.view (read Salesforce accounts, contacts and leads) and
--    crm.request_update (propose an update, which always needs approval).
-- 2. private.integration_oauth_states: short-lived OAuth state + PKCE verifier.
-- 3. private.set_integration_secret: stores a connection's credentials in
--    Supabase Vault. Only the server can call it.
-- 4. public.integration_logs: every Salesforce call, its result and error,
--    without record contents.
-- 5. public.crm_updates: proposed Salesforce updates. They are written by the
--    server only, wait for an approval (kind salesforce_write), and are applied
--    by the worker after approval, refusing to overwrite values that changed
--    in Salesforce in the meantime.
-- 6. Users can no longer open salesforce_write approvals directly: the payload
--    must come from the server, so it matches what will be written.
-- 7. The worker is also woken for approved updates and for health checks.

-- ---------------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------------
insert into public.permissions (key, category, description) values
  ('crm.view',           'CRM', 'Read Salesforce accounts, contacts and leads'),
  ('crm.request_update', 'CRM', 'Propose Salesforce record updates (each one needs approval)')
on conflict (key) do nothing;

insert into private.default_role_permissions (role, permission) values
  ('attorney', 'crm.view'), ('attorney', 'crm.request_update'),
  ('paralegal', 'crm.view'), ('paralegal', 'crm.request_update'),
  ('intake_specialist', 'crm.view'), ('intake_specialist', 'crm.request_update'),
  ('operations_manager', 'crm.view')
on conflict do nothing;

insert into public.role_permissions (organization_id, role, permission)
select o.id, d.role, d.permission
  from public.organizations o
  join private.default_role_permissions d on d.permission in ('crm.view', 'crm.request_update')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. OAuth state (authorization code flow with PKCE)
-- ---------------------------------------------------------------------------
create table private.integration_oauth_states (
  state          text primary key check (char_length(state) between 32 and 128),
  connection_id  uuid not null references public.integration_connections (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  code_verifier  text not null check (char_length(code_verifier) between 43 and 128),
  return_to      text not null,
  expires_at     timestamptz not null default now() + interval '10 minutes',
  created_at     timestamptz not null default now()
);
create index integration_oauth_states_connection_idx on private.integration_oauth_states (connection_id);
create index integration_oauth_states_user_idx on private.integration_oauth_states (user_id);
alter table private.integration_oauth_states enable row level security;
revoke all on private.integration_oauth_states from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Connection credentials in Vault (one JSON secret per connection)
-- ---------------------------------------------------------------------------
create or replace function private.set_integration_secret(connection uuid, secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing uuid;
begin
  if secret is null or char_length(secret) < 8 then
    raise exception 'Credentials are required' using errcode = '22023';
  end if;
  select s.vault_secret_id into existing from private.integration_connection_secrets s where s.connection_id = connection;
  if existing is null then
    insert into private.integration_connection_secrets (connection_id, vault_secret_id)
    values (connection, vault.create_secret(secret, 'integration_' || connection::text, 'Credentials for an integration connection'));
  else
    perform vault.update_secret(existing, secret);
    update private.integration_connection_secrets set updated_at = now() where connection_id = connection;
  end if;
end;
$$;
revoke all on function private.set_integration_secret(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Integration call log (no record contents)
-- ---------------------------------------------------------------------------
create table public.integration_logs (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  connection_id    uuid references public.integration_connections (id) on delete set null,
  integration_key  text not null references public.integrations (key) on delete cascade,
  user_id          uuid references public.profiles (id) on delete set null,
  action           text not null check (char_length(action) between 1 and 60),
  status           text not null check (status in ('succeeded', 'failed', 'denied')),
  http_status      int,
  error            text check (error is null or char_length(error) <= 1000),
  details          jsonb not null default '{}'::jsonb,
  duration_ms      int check (duration_ms is null or duration_ms >= 0),
  created_at       timestamptz not null default now()
);
create index integration_logs_org_created_idx on public.integration_logs (organization_id, created_at desc);
create index integration_logs_connection_idx  on public.integration_logs (connection_id);
create index integration_logs_user_idx        on public.integration_logs (user_id);

alter table public.integration_logs enable row level security;
create policy "integration_logs: own entries, managers and auditors" on public.integration_logs for select to authenticated
  using (user_id = (select auth.uid())
         or private.has_permission(organization_id, 'integrations.manage')
         or private.has_permission(organization_id, 'audit.view'));
revoke all on public.integration_logs from anon;
grant select on public.integration_logs to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Proposed Salesforce updates
-- ---------------------------------------------------------------------------
create table public.crm_updates (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  connection_id     uuid references public.integration_connections (id) on delete set null,
  approval_id       uuid unique references public.approvals (id) on delete set null,
  object_name       text not null check (object_name in ('Account', 'Contact', 'Lead')),
  record_id         text not null check (record_id ~ '^[A-Za-z0-9]{18}$'),
  record_label      text check (record_label is null or char_length(record_label) <= 300),
  changes           jsonb not null check (jsonb_typeof(changes) = 'object' and changes <> '{}'::jsonb),  -- {field: {from, to}}
  status            text not null default 'pending_approval'
                    check (status in ('pending_approval', 'queued', 'applying', 'applied', 'conflict', 'failed', 'rejected', 'cancelled')),
  attempts          int not null default 0,
  next_attempt_at   timestamptz,
  lease_expires_at  timestamptz,
  error             text check (error is null or char_length(error) <= 1000),
  requested_by      uuid references public.profiles (id) on delete set null,
  applied_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index crm_updates_org_created_idx on public.crm_updates (organization_id, created_at desc);
create index crm_updates_due_idx         on public.crm_updates (status, next_attempt_at) where status in ('queued', 'applying');
create index crm_updates_connection_idx  on public.crm_updates (connection_id);
create index crm_updates_requested_idx   on public.crm_updates (requested_by);
create trigger crm_updates_updated_at before update on public.crm_updates for each row execute function private.set_updated_at();

alter table public.crm_updates enable row level security;
create policy "crm_updates: requester, deciders, managers and auditors" on public.crm_updates for select to authenticated
  using (requested_by = (select auth.uid())
         or private.has_permission(organization_id, 'approvals.decide')
         or private.has_permission(organization_id, 'integrations.manage')
         or private.has_permission(organization_id, 'audit.view'));
revoke all on public.crm_updates from anon;
grant select on public.crm_updates to authenticated;

-- The worker claims due updates with a lease; a crashed attempt is retried
-- after the lease ends (the worker treats "already has the new value" as done).
create or replace function private.crm_claim_updates(max_jobs int)
returns setof public.crm_updates
language sql
security definer
set search_path = ''
as $$
  update public.crm_updates u
     set status = 'applying', attempts = u.attempts + 1, lease_expires_at = now() + interval '2 minutes'
   where u.id in (
     select c.id from public.crm_updates c
      where (c.status = 'queued' and c.next_attempt_at <= now())
         or (c.status = 'applying' and c.lease_expires_at < now())
      order by c.created_at
      for update skip locked
      limit greatest(1, least(max_jobs, 20)))
  returning u.*;
$$;
revoke all on function private.crm_claim_updates(int) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Approvals: salesforce_write requests come only from the server
-- ---------------------------------------------------------------------------
create or replace function private.guard_approval_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_end_user_request() or private.system_write() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- approvals for messages and documents are opened by their own guards
    -- (private.request_approval), so they always match the real content
    if new.kind in ('communication', 'document') or new.entity_type in ('communication', 'document') then
      raise exception 'Request approval from the message or document itself' using errcode = '42501';
    end if;
    -- Salesforce updates are proposed through the salesforce function, which
    -- records exactly what will be written
    if new.kind = 'salesforce_write' or new.entity_type = 'crm_update' then
      raise exception 'Propose Salesforce updates from the Salesforce page' using errcode = '42501';
    end if;
    new.requested_by  := (select auth.uid());
    new.requested_via := 'user';
    new.status        := 'pending';
    new.decided_by    := null;
    new.decided_at    := null;
    new.decision_note := null;
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id or new.case_id is distinct from old.case_id
     or new.kind is distinct from old.kind or new.title is distinct from old.title
     or new.summary is distinct from old.summary or new.entity_type is distinct from old.entity_type
     or new.entity_id is distinct from old.entity_id or new.payload is distinct from old.payload
     or new.risk_level is distinct from old.risk_level or new.requested_by is distinct from old.requested_by
     or new.requested_via is distinct from old.requested_via or new.expires_at is distinct from old.expires_at then
    raise exception 'An approval request cannot be edited; cancel it and request again' using errcode = '42501';
  end if;

  if new.status = old.status then
    -- no decision being made: decision fields stay as they are
    new.decided_by    := old.decided_by;
    new.decided_at    := old.decided_at;
    new.decision_note := old.decision_note;
    return new;
  end if;
  if old.status <> 'pending' then
    raise exception 'This approval has already been %', old.status using errcode = '42501';
  end if;

  if new.status in ('approved', 'rejected') then
    if old.requested_by = (select auth.uid()) then
      raise exception 'You cannot decide your own approval request' using errcode = '42501';
    end if;
    if not private.can_decide_approval(old.id) then
      raise exception 'You are not allowed to decide this approval' using errcode = '42501';
    end if;
  elsif new.status = 'cancelled' then
    if old.requested_by is distinct from (select auth.uid()) and not private.is_org_admin(old.organization_id) then
      raise exception 'Only the requester or an admin can cancel a request' using errcode = '42501';
    end if;
  else
    raise exception 'Invalid approval status change' using errcode = '42501';
  end if;

  new.decided_by := (select auth.uid());
  new.decided_at := now();
  return new;
end;
$$;

-- A decision moves the proposed update on: approved -> queued for the worker.
create or replace function private.on_crm_approval_decided()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind <> 'salesforce_write' or new.status = old.status or new.status = 'pending' then
    return null;
  end if;
  update public.crm_updates u
     set status = case new.status when 'approved' then 'queued' when 'rejected' then 'rejected' else 'cancelled' end,
         next_attempt_at = case when new.status = 'approved' then now() end
   where u.approval_id = new.id and u.status = 'pending_approval';
  if new.status = 'approved' then
    perform private.kick_agent_worker();
  end if;
  return null;
end;
$$;
revoke all on function private.on_crm_approval_decided() from public, anon, authenticated;
create trigger approvals_crm_decided after update of status on public.approvals
  for each row execute function private.on_crm_approval_decided();

-- ---------------------------------------------------------------------------
-- 7. Wake the worker for approved updates and Salesforce health checks
-- ---------------------------------------------------------------------------
create or replace function private.kick_agent_worker_if_due()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.agent_executions e
              where (e.status = 'queued' and e.next_attempt_at <= now())
                 or (e.status = 'running' and e.lease_expires_at < now()))
     or exists (select 1 from public.crm_updates u
                 where (u.status = 'queued' and u.next_attempt_at <= now())
                    or (u.status = 'applying' and u.lease_expires_at < now()))
     or exists (select 1 from public.integration_connections c
                 where c.integration_key = 'salesforce' and c.status = 'connected'
                   and (c.last_health_check_at is null or c.last_health_check_at < now() - interval '15 minutes')) then
    perform private.kick_agent_worker();
  end if;
end;
$$;
revoke all on function private.kick_agent_worker_if_due() from public, anon, authenticated;
