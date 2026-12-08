-- Phase 2a (part 2): roles, permissions and per-organization role permissions.
--
-- Model
-- * public.permissions  : fixed catalog of permission keys (migration-managed).
-- * public.roles        : fixed catalog describing each org_role value.
-- * public.role_permissions : per organization, which role holds which
--   permission. Seeded from defaults when an organization is created; org
--   admins may then grant or revoke for non-admin roles.
-- * Owners and admins hold every permission implicitly and cannot be edited,
--   so an admin can never lock themselves out or escalate through this table.
-- * A permission is a capability, not data access: matter content still
--   requires being on the case (see can_access_case / can_edit_case).
-- * Membership management (invite, role change, suspend) stays admin-only and
--   is NOT a delegable permission, so role_permissions cannot be used to
--   build a path to admin.

-- ---------------------------------------------------------------------------
-- Catalogs
-- ---------------------------------------------------------------------------
create table public.permissions (
  key          text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  category     text not null,
  description  text not null
);

create table public.roles (
  key          public.org_role primary key,
  name         text not null,
  description  text not null,
  is_admin     boolean not null default false,  -- holds every permission implicitly
  sort_order   int not null
);

insert into public.permissions (key, category, description) values
  ('cases.create',          'Cases',          'Open new matters'),
  ('cases.edit',            'Cases',          'Edit matters the user is lead or editor on'),
  ('cases.view_all',        'Cases',          'Read every matter in the organization (otherwise only assigned matters)'),
  ('clients.view_all',      'Clients',        'Read every client record (otherwise only clients of assigned matters)'),
  ('clients.manage',        'Clients',        'Create and edit client records'),
  ('documents.upload',      'Documents',      'Upload and edit documents on matters the user can edit'),
  ('knowledge.view',        'Knowledge',      'Read firm knowledge documents (templates, policies)'),
  ('knowledge.manage',      'Knowledge',      'Add and edit firm knowledge documents'),
  ('tasks.manage',          'Tasks',          'Create and edit tasks'),
  ('communications.draft',  'Communications', 'Draft client communications (sending always needs approval)'),
  ('approvals.decide',      'Approvals',      'Approve or reject requests (never one''s own)'),
  ('ai.use',                'AI',             'Use the AI assistant'),
  ('agents.run',            'AI',             'Start AI agent runs'),
  ('agents.manage',         'AI',             'Configure AI agents'),
  ('workflows.run',         'AI',             'Start workflows'),
  ('workflows.manage',      'AI',             'Create and edit workflows'),
  ('integrations.manage',   'Administration', 'Connect and configure integrations'),
  ('mcp.manage',            'Administration', 'Manage MCP servers and tools'),
  ('mcp.use',               'Administration', 'Connect external MCP clients to Knight AI'),
  ('analytics.view',        'Insights',       'View firm analytics'),
  ('ai_usage.view',         'Insights',       'View AI usage and cost for the organization'),
  ('audit.view',            'Insights',       'Read the organization activity log');

insert into public.roles (key, name, description, is_admin, sort_order) values
  ('owner',              'Owner',                'Full control, including other owners', true,  10),
  ('admin',              'Organization Admin',   'Manages members, departments, settings and all matters', true, 20),
  ('attorney',           'Attorney',             'Handles matters, approves outbound work', false, 30),
  ('paralegal',          'Paralegal',            'Supports matters, drafts and documents', false, 40),
  ('intake_specialist',  'Intake Specialist',    'Opens new matters and client records', false, 50),
  ('operations_manager', 'Operations Manager',   'Runs operations, workflows and reporting', false, 60),
  ('it_admin',           'IT Administrator',     'Manages integrations and MCP; no matter access by default', false, 70),
  ('member',             'Member',               'Read access to matters they are added to', false, 80);

-- Defaults copied into each new organization. Private: not exposed via the API.
create table private.default_role_permissions (
  role        public.org_role not null,
  permission  text not null references public.permissions (key) on delete cascade,
  primary key (role, permission)
);

insert into private.default_role_permissions (role, permission)
select r.role::public.org_role, p
from (values
  ('attorney',           array['cases.create','cases.edit','clients.manage','documents.upload','knowledge.view',
                               'tasks.manage','communications.draft','approvals.decide','ai.use','agents.run',
                               'workflows.run','analytics.view','mcp.use']),
  ('paralegal',          array['cases.edit','clients.manage','documents.upload','knowledge.view','tasks.manage',
                               'communications.draft','ai.use','agents.run','workflows.run','mcp.use']),
  ('intake_specialist',  array['cases.create','cases.edit','clients.view_all','clients.manage','documents.upload',
                               'knowledge.view','tasks.manage','communications.draft','ai.use','agents.run']),
  ('operations_manager', array['cases.create','cases.edit','clients.view_all','clients.manage','documents.upload',
                               'knowledge.view','knowledge.manage','tasks.manage','communications.draft','ai.use',
                               'agents.run','workflows.run','workflows.manage','analytics.view','ai_usage.view']),
  ('it_admin',           array['knowledge.view','integrations.manage','mcp.manage','audit.view','ai_usage.view']),
  ('member',             array['knowledge.view'])
) as r(role, perms), unnest(r.perms) as p;

-- ---------------------------------------------------------------------------
-- Per-organization role permissions
-- ---------------------------------------------------------------------------
create table public.role_permissions (
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  role             public.org_role not null check (role not in ('owner', 'admin')),
  permission       text not null references public.permissions (key) on delete cascade,
  granted_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  primary key (organization_id, role, permission)
);
create index role_permissions_permission_idx on public.role_permissions (permission);

create or replace function private.seed_role_permissions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.role_permissions (organization_id, role, permission)
  select new.id, d.role, d.permission from private.default_role_permissions d
  on conflict do nothing;
  return new;
end;
$$;
create trigger organizations_seed_role_permissions after insert on public.organizations
  for each row execute function private.seed_role_permissions();

-- Existing organizations get the defaults too.
insert into public.role_permissions (organization_id, role, permission)
select o.id, d.role, d.permission
from public.organizations o cross join private.default_role_permissions d
on conflict do nothing;

-- granted_by is the caller; every change lands in the audit trail.
create or replace function private.guard_role_permission_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if private.is_end_user_request() then
      new.granted_by := (select auth.uid());
    end if;
    return new;
  end if;
  return old;
end;
$$;
create trigger role_permissions_guard before insert on public.role_permissions
  for each row execute function private.guard_role_permission_change();

create or replace function private.log_role_permission_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record := coalesce(new, old);
begin
  -- skip the automatic seeding done for a brand-new organization
  if tg_op = 'INSERT' and not private.is_end_user_request() then
    return null;
  end if;
  if exists (select 1 from public.organizations o where o.id = r.organization_id) then
    insert into public.activity_logs (organization_id, actor_id, action, entity_type, details)
    values (r.organization_id, (select auth.uid()),
            case tg_op when 'INSERT' then 'role_permission.granted' else 'role_permission.revoked' end,
            'role_permission',
            jsonb_build_object('role', r.role, 'permission', r.permission));
  end if;
  return null;
end;
$$;
create trigger role_permissions_log after insert or delete on public.role_permissions
  for each row execute function private.log_role_permission_change();

-- ---------------------------------------------------------------------------
-- Permission check used by policies from here on.
-- Super admins and org owners/admins hold every permission.
-- ---------------------------------------------------------------------------
create or replace function private.has_permission(org uuid, perm text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.is_super_admin()
      or private.is_org_admin(org)
      or exists (
        select 1
        from public.organization_members m
        join public.organizations o on o.id = m.organization_id
        join public.profiles p on p.id = m.user_id
        join public.role_permissions rp
          on rp.organization_id = m.organization_id and rp.role = m.role
        where m.organization_id = org
          and m.user_id = (select auth.uid())
          and m.status = 'active'
          and o.status = 'active'
          and p.status = 'active'
          and rp.permission = perm
      );
$$;
revoke all on function private.has_permission(uuid, text) from public;
grant execute on function private.has_permission(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Move existing case rules onto permissions (same defaults as before, plus
-- intake specialists, who open matters).
-- ---------------------------------------------------------------------------

-- Read: admins, holders of cases.view_all, and members assigned to the case.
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
            private.has_permission(c.organization_id, 'cases.view_all')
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

-- Write: admins, or holders of cases.edit who lead the case or are lead/editor on it.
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
              private.has_permission(c.organization_id, 'cases.edit')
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

drop policy "cases: case staff create" on public.cases;
create policy "cases: holders of cases.create insert"
  on public.cases for insert to authenticated
  with check (private.has_permission(organization_id, 'cases.create'));

-- ---------------------------------------------------------------------------
-- An organization always keeps at least one active owner. Applies to every
-- caller, super admins included. Cascades from deleting the organization or
-- the user's account are allowed.
-- ---------------------------------------------------------------------------
create or replace function private.guard_last_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'owner' and old.status = 'active'
     and (tg_op = 'DELETE' or new.role <> 'owner' or new.status <> 'active')
     and exists (select 1 from public.organizations o where o.id = old.organization_id)
     and exists (select 1 from public.profiles p where p.id = old.user_id)
     and not exists (
       select 1 from public.organization_members m
       where m.organization_id = old.organization_id
         and m.role = 'owner' and m.status = 'active' and m.id <> old.id
     ) then
    raise exception 'An organization must keep at least one active owner' using errcode = '23514';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger organization_members_last_owner
  before update or delete on public.organization_members
  for each row execute function private.guard_last_owner();

-- ---------------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------------
alter table public.permissions      enable row level security;
alter table public.roles            enable row level security;
alter table public.role_permissions enable row level security;
alter table private.default_role_permissions enable row level security;

create policy "permissions: signed-in users read"
  on public.permissions for select to authenticated using (true);

create policy "roles: signed-in users read"
  on public.roles for select to authenticated using (true);

create policy "role_permissions: members read"
  on public.role_permissions for select to authenticated
  using (private.is_super_admin() or private.is_org_member(organization_id));

create policy "role_permissions: admins grant"
  on public.role_permissions for insert to authenticated
  with check (private.is_super_admin() or private.is_org_admin(organization_id));

create policy "role_permissions: admins revoke"
  on public.role_permissions for delete to authenticated
  using (private.is_super_admin() or private.is_org_admin(organization_id));

revoke all on public.permissions, public.roles, public.role_permissions from anon;
grant select on public.permissions, public.roles to authenticated;
grant select, insert, delete on public.role_permissions to authenticated;
