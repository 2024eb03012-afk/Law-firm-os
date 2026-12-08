-- Knight AI Workspace: Row Level Security.
--
-- Access model
-- * Super admin (public.super_admins): everything, platform-wide.
-- * Organization owner/admin (active membership): everything inside their
--   organization, including all cases.
-- * Other active members: their organization's directory and departments,
--   and only the cases they are explicitly on (case_members) or lead.
-- * Case roles: lead and editor can change a case, viewer can only read.
--   Leads can manage the case's member list.
-- * anon: nothing.
--
-- All helpers read auth.uid() themselves and take no user id argument, so a
-- caller can only ever ask about their own access. They are SECURITY DEFINER
-- to read membership tables without recursing through RLS, and they live in
-- the private schema, which the Data API does not expose.

-- ---------------------------------------------------------------------------
-- Helper functions
-- ---------------------------------------------------------------------------
create or replace function private.is_super_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.super_admins sa
    where sa.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_active_profile()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.status = 'active'
  );
$$;

create or replace function private.has_org_role(org uuid, roles public.org_role[])
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    join public.profiles p on p.id = m.user_id
    where m.organization_id = org
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and m.role = any (roles)
      and o.status = 'active'
      and p.status = 'active'
  );
$$;

create or replace function private.is_org_member(org uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.has_org_role(org, enum_range(null::public.org_role));
$$;

create or replace function private.is_org_admin(org uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.has_org_role(org, array['owner', 'admin']::public.org_role[]);
$$;

create or replace function private.is_org_owner(org uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.has_org_role(org, array['owner']::public.org_role[]);
$$;

-- Read access to one case.
create or replace function private.can_access_case(target_case uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.is_super_admin()
      or exists (
        select 1 from public.cases c
        where c.id = target_case
          and (
            private.is_org_admin(c.organization_id)
            or (
              private.is_org_member(c.organization_id)
              and (
                c.lead_attorney_id = (select auth.uid())
                or exists (
                  select 1 from public.case_members cm
                  where cm.case_id = c.id and cm.user_id = (select auth.uid())
                )
              )
            )
          )
      );
$$;

-- Write access to one case (and its documents).
create or replace function private.can_edit_case(target_case uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.is_super_admin()
      or exists (
        select 1 from public.cases c
        where c.id = target_case
          and (
            private.is_org_admin(c.organization_id)
            or (
              private.has_org_role(c.organization_id,
                array['attorney', 'paralegal', 'operations_manager']::public.org_role[])
              and (
                c.lead_attorney_id = (select auth.uid())
                or exists (
                  select 1 from public.case_members cm
                  where cm.case_id = c.id
                    and cm.user_id = (select auth.uid())
                    and cm.role in ('lead', 'editor')
                )
              )
            )
          )
      );
$$;

-- Manage the member list of one case.
create or replace function private.can_manage_case_members(target_case uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.is_super_admin()
      or exists (
        select 1 from public.cases c
        where c.id = target_case
          and (
            private.is_org_admin(c.organization_id)
            or (
              private.is_org_member(c.organization_id)
              and exists (
                select 1 from public.case_members cm
                where cm.case_id = c.id
                  and cm.user_id = (select auth.uid())
                  and cm.role = 'lead'
              )
            )
          )
      );
$$;

-- Two users share at least one active organization (for the people directory).
create or replace function private.shares_org_with(other_user uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members mine
    join public.organization_members theirs
      on theirs.organization_id = mine.organization_id
    where mine.user_id = (select auth.uid())
      and mine.status = 'active'
      and theirs.user_id = other_user
      and theirs.status in ('active', 'invited')
  );
$$;

revoke all on all functions in schema private from public;
grant execute on function
  private.is_super_admin(),
  private.is_active_profile(),
  private.has_org_role(uuid, public.org_role[]),
  private.is_org_member(uuid),
  private.is_org_admin(uuid),
  private.is_org_owner(uuid),
  private.can_access_case(uuid),
  private.can_edit_case(uuid),
  private.can_manage_case_members(uuid),
  private.shares_org_with(uuid)
to authenticated;

-- A request comes from a signed-in end user (not the service role, the SQL
-- editor or a migration). Guards below only constrain end users.
create or replace function private.is_end_user_request()
returns boolean
language sql stable
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                  nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
                  '') <> 'service_role';
$$;

-- ---------------------------------------------------------------------------
-- Guard triggers: rules RLS alone cannot express (column-level and
-- old-vs-new checks). They raise, so a blocked change fails loudly. They run
-- as the owner so their lookups are not filtered by the caller's RLS; they
-- still read the caller from auth.uid().
-- ---------------------------------------------------------------------------

-- Organizations: only a super admin may change status or slug.
create or replace function private.guard_organization_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.is_end_user_request() and not private.is_super_admin() then
    if new.status is distinct from old.status or new.slug is distinct from old.slug
       or new.created_by is distinct from old.created_by then
      raise exception 'Only a platform administrator can change organization status, slug or owner'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger organizations_guard before update on public.organizations
  for each row execute function private.guard_organization_update();

-- Profiles: users may edit their own name, title and avatar only.
create or replace function private.guard_profile_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.is_end_user_request() and not private.is_super_admin() then
    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.status is distinct from old.status then
      raise exception 'Profile id, email and status cannot be changed here'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger profiles_guard before update on public.profiles
  for each row execute function private.guard_profile_update();

-- Memberships: stop privilege escalation.
-- * Only owners (or super admins) can create, change or remove owner rows.
-- * End users can only invite (status forced to 'invited'); the invited
--   user accepts through accept_invitation(). Admins cannot activate others.
-- * Nobody changes their own role or status, except accepting an invite.
-- * The organization of a membership never changes.
create or replace function private.guard_membership_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  org uuid := coalesce(new.organization_id, old.organization_id);
begin
  if not private.is_end_user_request() or private.is_super_admin() then
    return coalesce(new, old);
  end if;

  if tg_op = 'UPDATE' then
    if new.organization_id <> old.organization_id or new.user_id <> old.user_id then
      raise exception 'A membership cannot move between organizations or users' using errcode = '42501';
    end if;
    if old.user_id = (select auth.uid()) then
      -- the one self-change allowed: accepting an invitation, role unchanged
      if not (old.status = 'invited' and new.status = 'active' and new.role = old.role)
         and (new.role <> old.role or new.status <> old.status) then
        raise exception 'You cannot change your own role or status' using errcode = '42501';
      end if;
    elsif old.status = 'invited' and new.status = 'active' then
      raise exception 'An invitation can only be accepted by the invited user' using errcode = '42501';
    end if;
  end if;

  if (tg_op in ('INSERT', 'UPDATE') and new.role = 'owner')
     or (tg_op in ('UPDATE', 'DELETE') and old.role = 'owner') then
    if not private.is_org_owner(org) then
      raise exception 'Only an organization owner can grant, change or remove the owner role'
        using errcode = '42501';
    end if;
  end if;

  if tg_op = 'INSERT' then
    -- admins invite; the user must accept before gaining any access
    new.invited_by := (select auth.uid());
    new.status := 'invited';
  end if;

  return coalesce(new, old);
end;
$$;
create trigger organization_members_guard
  before insert or update or delete on public.organization_members
  for each row execute function private.guard_membership_change();

-- Cases: set ownership fields server-side; organization never changes;
-- lead attorney must be an active member of the same organization.
create or replace function private.guard_case_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.organization_id <> old.organization_id then
    raise exception 'A case cannot move to another organization' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' and private.is_end_user_request() then
    new.created_by := (select auth.uid());
  end if;
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by;
  end if;

  if new.lead_attorney_id is not null
     and (tg_op = 'INSERT' or new.lead_attorney_id is distinct from old.lead_attorney_id)
     and not exists (
       select 1 from public.organization_members m
       where m.organization_id = new.organization_id
         and m.user_id = new.lead_attorney_id
         and m.status = 'active'
     ) then
    raise exception 'Lead attorney must be an active member of the organization' using errcode = '23514';
  end if;

  if new.status in ('closed_won', 'closed_lost') and new.closed_at is null then
    new.closed_at := now();
  elsif new.status not in ('closed_won', 'closed_lost') then
    new.closed_at := null;
  end if;

  return new;
end;
$$;
create trigger cases_guard before insert or update on public.cases
  for each row execute function private.guard_case_change();

-- The creator of a case becomes its lead so they keep access to it.
create or replace function private.add_case_creator_as_lead()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.created_by is not null and exists (
    select 1 from public.organization_members m
    where m.organization_id = new.organization_id
      and m.user_id = new.created_by
      and m.status = 'active'
  ) then
    insert into public.case_members (organization_id, case_id, user_id, role, added_by)
    values (new.organization_id, new.id, new.created_by, 'lead', new.created_by)
    on conflict (case_id, user_id) do nothing;
  end if;
  return new;
end;
$$;
create trigger cases_add_creator after insert on public.cases
  for each row execute function private.add_case_creator_as_lead();

-- Case members: organization comes from the case; the member must belong to
-- that organization; nobody but an org admin edits their own case role.
create or replace function private.guard_case_member_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  case_org uuid;
begin
  if tg_op in ('INSERT', 'UPDATE') then
    select c.organization_id into case_org from public.cases c where c.id = new.case_id;
    new.organization_id := case_org;

    if tg_op = 'UPDATE' and (new.case_id <> old.case_id or new.user_id <> old.user_id) then
      raise exception 'A case membership cannot move between cases or users' using errcode = '42501';
    end if;

    if not exists (
      select 1 from public.organization_members m
      where m.organization_id = case_org and m.user_id = new.user_id and m.status = 'active'
    ) then
      raise exception 'Only active members of the organization can be added to its cases'
        using errcode = '23514';
    end if;

    if private.is_end_user_request() then
      if tg_op = 'INSERT' then
        new.added_by := (select auth.uid());
      end if;
      if tg_op = 'UPDATE' and old.user_id = (select auth.uid())
         and new.role <> old.role
         and not (private.is_super_admin() or private.is_org_admin(case_org)) then
        raise exception 'You cannot change your own case role' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;
  return old;
end;
$$;
create trigger case_members_guard before insert or update on public.case_members
  for each row execute function private.guard_case_member_change();

-- Activity logs: actor is always the caller; append-only.
create or replace function private.guard_activity_log_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.is_end_user_request() then
    new.actor_id := (select auth.uid());
    new.created_at := now();
  end if;
  if new.case_id is not null and not exists (
    select 1 from public.cases c
    where c.id = new.case_id and c.organization_id = new.organization_id
  ) then
    raise exception 'Case does not belong to this organization' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger activity_logs_guard before insert on public.activity_logs
  for each row execute function private.guard_activity_log_insert();

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere and take anon out of the picture entirely.
-- ---------------------------------------------------------------------------
alter table public.organizations        enable row level security;
alter table public.departments          enable row level security;
alter table public.profiles             enable row level security;
alter table public.super_admins         enable row level security;
alter table public.organization_members enable row level security;
alter table public.cases                enable row level security;
alter table public.case_members         enable row level security;
alter table public.activity_logs        enable row level security;

revoke all on
  public.organizations, public.departments, public.profiles, public.super_admins,
  public.organization_members, public.cases, public.case_members, public.activity_logs
from anon;

-- Append-only audit trail and read-only super admin list, even for
-- authenticated users (RLS would block these anyway; this is a second lock).
revoke update, delete on public.activity_logs from authenticated;
revoke insert, update, delete on public.super_admins from authenticated;
-- Profiles are created only by the auth trigger.
revoke insert, delete on public.profiles from authenticated;

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------

-- organizations
create policy "organizations: members read"
  on public.organizations for select to authenticated
  using (private.is_super_admin() or private.is_org_member(id));

create policy "organizations: super admin creates"
  on public.organizations for insert to authenticated
  with check (private.is_super_admin());

create policy "organizations: admins update"
  on public.organizations for update to authenticated
  using (private.is_super_admin() or private.is_org_admin(id))
  with check (private.is_super_admin() or private.is_org_admin(id));

create policy "organizations: super admin deletes"
  on public.organizations for delete to authenticated
  using (private.is_super_admin());

-- departments
create policy "departments: members read"
  on public.departments for select to authenticated
  using (private.is_super_admin() or private.is_org_member(organization_id));

create policy "departments: admins insert"
  on public.departments for insert to authenticated
  with check (private.is_super_admin() or private.is_org_admin(organization_id));

create policy "departments: admins update"
  on public.departments for update to authenticated
  using (private.is_super_admin() or private.is_org_admin(organization_id))
  with check (private.is_super_admin() or private.is_org_admin(organization_id));

create policy "departments: admins delete"
  on public.departments for delete to authenticated
  using (private.is_super_admin() or private.is_org_admin(organization_id));

-- profiles
create policy "profiles: read self and colleagues"
  on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or private.is_super_admin()
    or private.shares_org_with(id)
  );

create policy "profiles: update self"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()) or private.is_super_admin())
  with check (id = (select auth.uid()) or private.is_super_admin());

-- super_admins: a user can see whether they are one; nothing else.
create policy "super_admins: read own row"
  on public.super_admins for select to authenticated
  using (user_id = (select auth.uid()));

-- organization_members
create policy "organization_members: read own and organization"
  on public.organization_members for select to authenticated
  using (
    user_id = (select auth.uid())
    or private.is_super_admin()
    or private.is_org_member(organization_id)
  );

create policy "organization_members: admins insert"
  on public.organization_members for insert to authenticated
  with check (private.is_super_admin() or private.is_org_admin(organization_id));

create policy "organization_members: admins update"
  on public.organization_members for update to authenticated
  using (private.is_super_admin() or private.is_org_admin(organization_id))
  with check (private.is_super_admin() or private.is_org_admin(organization_id));

create policy "organization_members: admins delete"
  on public.organization_members for delete to authenticated
  using (private.is_super_admin() or private.is_org_admin(organization_id));

-- cases
-- The creator clause lets INSERT ... RETURNING see the new row (Postgres
-- checks returned rows against this policy before the lead row exists).
-- created_by is forced to the caller by guard_case_change, and the creator
-- must still be an active member of the organization.
create policy "cases: authorized read"
  on public.cases for select to authenticated
  using (
    private.can_access_case(id)
    or (created_by = (select auth.uid()) and private.is_org_member(organization_id))
  );

create policy "cases: case staff create"
  on public.cases for insert to authenticated
  with check (
    private.is_super_admin()
    or private.has_org_role(organization_id,
         array['owner', 'admin', 'attorney', 'operations_manager']::public.org_role[])
  );

create policy "cases: editors update"
  on public.cases for update to authenticated
  using (private.can_edit_case(id))
  with check (private.can_edit_case(id));

create policy "cases: admins delete"
  on public.cases for delete to authenticated
  using (private.is_super_admin() or private.is_org_admin(organization_id));

-- case_members
create policy "case_members: read for case readers"
  on public.case_members for select to authenticated
  using (private.can_access_case(case_id));

create policy "case_members: managers insert"
  on public.case_members for insert to authenticated
  with check (private.can_manage_case_members(case_id));

create policy "case_members: managers update"
  on public.case_members for update to authenticated
  using (private.can_manage_case_members(case_id))
  with check (private.can_manage_case_members(case_id));

create policy "case_members: managers delete"
  on public.case_members for delete to authenticated
  using (private.can_manage_case_members(case_id));

-- activity_logs
create policy "activity_logs: admins and case readers read"
  on public.activity_logs for select to authenticated
  using (
    private.is_super_admin()
    or private.is_org_admin(organization_id)
    or (case_id is not null and private.can_access_case(case_id))
    or (case_id is null and actor_id = (select auth.uid()) and private.is_org_member(organization_id))
  );

create policy "activity_logs: members append"
  on public.activity_logs for insert to authenticated
  with check (
    private.is_super_admin()
    or (
      private.is_org_member(organization_id)
      and (case_id is null or private.can_access_case(case_id))
    )
  );

-- ---------------------------------------------------------------------------
-- RPC: accept an invitation. The only way a user changes their own
-- membership, and only from invited to active.
-- ---------------------------------------------------------------------------
create or replace function public.accept_invitation(org uuid)
returns public.organization_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.organization_members;
begin
  if (select auth.uid()) is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;

  update public.organization_members m
     set status = 'active'
   where m.organization_id = org
     and m.user_id = (select auth.uid())
     and m.status = 'invited'
  returning m.* into row;

  if row.id is null then
    raise exception 'No pending invitation for this organization' using errcode = 'P0002';
  end if;

  insert into public.activity_logs (organization_id, actor_id, action, entity_type, entity_id)
  values (org, (select auth.uid()), 'membership.accepted', 'organization_member', row.id);

  return row;
end;
$$;

revoke all on function public.accept_invitation(uuid) from public, anon;
grant execute on function public.accept_invitation(uuid) to authenticated;
