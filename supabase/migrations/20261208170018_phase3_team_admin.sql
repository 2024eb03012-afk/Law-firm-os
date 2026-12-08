-- Phase 3: team administration.
--
-- 1. Admins can see the profile (name, email) of everyone who holds a
--    membership in an organization they administer, whatever its status.
--    Before this, suspended members showed up nameless in the team list.
-- 2. An invited user can read the name of the organization that invited
--    them, so the invitation screen can say who is inviting. They still see
--    no members, matters or anything else until they accept.
-- 3. Removing a member also removes their matter assignments in that
--    organization, so a later re-invite does not silently restore access.
-- 4. Team changes (memberships, departments, matter access) are written to
--    the append-only activity log, with the caller as actor.

-- ---------------------------------------------------------------------------
-- 1. Profiles visible to the admins of the member's organization
-- ---------------------------------------------------------------------------
create or replace function private.administers_member(other_user uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members theirs
    where theirs.user_id = other_user
      and private.is_org_admin(theirs.organization_id)
  );
$$;

revoke all on function private.administers_member(uuid) from public;
grant execute on function private.administers_member(uuid) to authenticated;

drop policy "profiles: read self and colleagues" on public.profiles;
create policy "profiles: read self and colleagues"
  on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or private.is_super_admin()
    or private.shares_org_with(id)
    or private.administers_member(id)
  );

-- ---------------------------------------------------------------------------
-- 2. Invitees read the inviting organization (name and slug only exist)
-- ---------------------------------------------------------------------------
create or replace function private.has_pending_invitation(org uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = org
      and m.user_id = (select auth.uid())
      and m.status = 'invited'
      and o.status = 'active'
  );
$$;

revoke all on function private.has_pending_invitation(uuid) from public;
grant execute on function private.has_pending_invitation(uuid) to authenticated;

create policy "organizations: invitees read"
  on public.organizations for select to authenticated
  using (private.has_pending_invitation(id));

-- ---------------------------------------------------------------------------
-- 3. Removing a member clears their matter assignments in that organization
-- ---------------------------------------------------------------------------
create or replace function private.clear_case_access_on_member_removal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.case_members cm
  where cm.organization_id = old.organization_id
    and cm.user_id = old.user_id;
  return null;
end;
$$;

create trigger organization_members_clear_case_access
  after delete on public.organization_members
  for each row execute function private.clear_case_access_on_member_removal();

-- ---------------------------------------------------------------------------
-- 4. Audit team changes
-- ---------------------------------------------------------------------------
create or replace function private.write_team_log(
  org uuid, target_case uuid, act text, etype text, eid uuid, det jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Skip when the parent row is going away in a cascade (organization or
  -- case deleted): the log row would reference a row that no longer exists.
  if not exists (select 1 from public.organizations o where o.id = org) then
    return;
  end if;
  if target_case is not null and not exists (select 1 from public.cases c where c.id = target_case) then
    return;
  end if;
  insert into public.activity_logs (organization_id, case_id, actor_id, action, entity_type, entity_id, details)
  values (org, target_case, (select auth.uid()), act, etype, eid, coalesce(det, '{}'::jsonb));
end;
$$;

create or replace function private.log_membership_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.write_team_log(new.organization_id, null, 'member.invited', 'organization_member', new.id,
      jsonb_build_object('user_id', new.user_id, 'role', new.role, 'status', new.status));
  elsif tg_op = 'DELETE' then
    perform private.write_team_log(old.organization_id, null, 'member.removed', 'organization_member', old.id,
      jsonb_build_object('user_id', old.user_id, 'role', old.role, 'status', old.status));
  else
    if new.role is distinct from old.role then
      perform private.write_team_log(new.organization_id, null, 'member.role_changed', 'organization_member', new.id,
        jsonb_build_object('user_id', new.user_id, 'from', old.role, 'to', new.role));
    end if;
    -- invited -> active is logged by accept_invitation() as membership.accepted
    if new.status is distinct from old.status and not (old.status = 'invited' and new.status = 'active') then
      perform private.write_team_log(new.organization_id, null, 'member.status_changed', 'organization_member', new.id,
        jsonb_build_object('user_id', new.user_id, 'from', old.status, 'to', new.status));
    end if;
    if new.department_id is distinct from old.department_id then
      perform private.write_team_log(new.organization_id, null, 'member.department_changed', 'organization_member', new.id,
        jsonb_build_object('user_id', new.user_id, 'from', old.department_id, 'to', new.department_id));
    end if;
  end if;
  return null;
end;
$$;

create trigger organization_members_audit
  after insert or update or delete on public.organization_members
  for each row execute function private.log_membership_change();

create or replace function private.log_department_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.write_team_log(new.organization_id, null, 'department.created', 'department', new.id,
      jsonb_build_object('name', new.name));
  elsif tg_op = 'DELETE' then
    perform private.write_team_log(old.organization_id, null, 'department.deleted', 'department', old.id,
      jsonb_build_object('name', old.name));
  elsif new.name is distinct from old.name or new.status is distinct from old.status
        or new.description is distinct from old.description then
    perform private.write_team_log(new.organization_id, null, 'department.updated', 'department', new.id,
      jsonb_build_object('name', new.name, 'from_name', old.name, 'status', new.status));
  end if;
  return null;
end;
$$;

create trigger departments_audit
  after insert or update or delete on public.departments
  for each row execute function private.log_department_change();

create or replace function private.log_case_member_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.write_team_log(new.organization_id, new.case_id, 'case_member.added', 'case_member', new.id,
      jsonb_build_object('user_id', new.user_id, 'role', new.role));
  elsif tg_op = 'DELETE' then
    perform private.write_team_log(old.organization_id, old.case_id, 'case_member.removed', 'case_member', old.id,
      jsonb_build_object('user_id', old.user_id, 'role', old.role));
  elsif new.role is distinct from old.role then
    perform private.write_team_log(new.organization_id, new.case_id, 'case_member.role_changed', 'case_member', new.id,
      jsonb_build_object('user_id', new.user_id, 'from', old.role, 'to', new.role));
  end if;
  return null;
end;
$$;

create trigger case_members_audit
  after insert or update or delete on public.case_members
  for each row execute function private.log_case_member_change();

-- Trigger functions are not callable through the API.
revoke all on function
  private.clear_case_access_on_member_removal(),
  private.write_team_log(uuid, uuid, text, text, uuid, jsonb),
  private.log_membership_change(),
  private.log_department_change(),
  private.log_case_member_change()
from public, anon, authenticated;
