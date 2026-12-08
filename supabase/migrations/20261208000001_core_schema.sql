-- Knight AI Workspace: core multi-tenant schema.
--
-- Tables: organizations, departments, profiles, organization_members, cases,
-- case_members, activity_logs, plus super_admins (platform operators).
--
-- Design notes
-- * Every organization-specific row carries organization_id, so RLS can scope
--   it without joins through untrusted input.
-- * Privilege lives in two places only: super_admins (platform) and
--   organization_members.role (tenant). Neither can be written by a normal
--   signed-in user for themselves; see 20261208000002_rls_policies.sql.
-- * Signing up creates a bare profile and nothing else: no organization, no
--   membership, no admin flag.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.org_role as enum (
  'owner',               -- full control of the organization, incl. other owners
  'admin',               -- manages members, departments and all cases
  'attorney',
  'paralegal',
  'operations_manager',
  'member'               -- read access to cases they are added to
);

create type public.membership_status as enum ('invited', 'active', 'suspended');
create type public.record_status as enum ('active', 'suspended', 'archived');
create type public.case_member_role as enum ('lead', 'editor', 'viewer');

create type public.case_status as enum (
  'intake', 'active', 'under_review', 'demand_sent',
  'settlement_discussions', 'litigation', 'closed_won', 'closed_lost'
);

create type public.case_priority as enum ('low', 'medium', 'high');

-- ---------------------------------------------------------------------------
-- Private schema for helpers. Not exposed through the Data API, so nothing in
-- it can be called directly over REST/RPC.
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 200),
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  status      public.record_status not null default 'active',
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.departments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null check (char_length(name) between 1 and 200),
  description      text,
  status           public.record_status not null default 'active',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, name),
  unique (organization_id, id)          -- target for composite FKs below
);

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  full_name   text check (full_name is null or char_length(full_name) <= 200),
  avatar_url  text,
  title       text,
  status      public.record_status not null default 'active',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Platform operators. Granted only from the SQL editor or with the service
-- role; no client policy allows writes.
create table public.super_admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  granted_by  uuid references auth.users (id) on delete set null,
  note        text,
  created_at  timestamptz not null default now()
);

create table public.organization_members (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  department_id    uuid,
  role             public.org_role not null default 'member',
  status           public.membership_status not null default 'invited',
  invited_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, user_id),
  -- a member's department must belong to the same organization
  foreign key (organization_id, department_id)
    references public.departments (organization_id, id) on delete set null (department_id)
);

create table public.cases (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  department_id    uuid,
  case_number      text not null check (char_length(case_number) between 1 and 64),
  title            text,
  client_name      text,
  case_type        text not null,
  status           public.case_status not null default 'intake',
  priority         public.case_priority not null default 'medium',
  lead_attorney_id uuid references public.profiles (id) on delete set null,
  description      text,
  jurisdiction     text default 'California',
  intake_date      date,
  closed_at        timestamptz,
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, case_number),
  unique (organization_id, id),
  foreign key (organization_id, department_id)
    references public.departments (organization_id, id) on delete set null (department_id)
);

create table public.case_members (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  case_id          uuid not null,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  role             public.case_member_role not null default 'viewer',
  added_by         uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (case_id, user_id),
  -- organization_id must match the case's organization
  foreign key (organization_id, case_id)
    references public.cases (organization_id, id) on delete cascade
);

-- Append-only audit trail.
create table public.activity_logs (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  case_id          uuid references public.cases (id) on delete set null,
  actor_id         uuid references public.profiles (id) on delete set null,
  action           text not null check (char_length(action) between 1 and 100),
  entity_type      text,
  entity_id        uuid,
  details          jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes (FK columns and the columns RLS helpers filter on)
-- ---------------------------------------------------------------------------
create index departments_org_idx            on public.departments (organization_id);
create index org_members_user_idx           on public.organization_members (user_id) where status = 'active';
create index org_members_org_role_idx       on public.organization_members (organization_id, role);
create index org_members_department_idx     on public.organization_members (department_id);
create index cases_org_status_idx           on public.cases (organization_id, status);
create index cases_org_updated_idx          on public.cases (organization_id, updated_at desc);
create index cases_lead_attorney_idx        on public.cases (lead_attorney_id);
create index cases_department_idx           on public.cases (department_id);
create index cases_created_by_idx           on public.cases (created_by);
create index case_members_user_idx          on public.case_members (user_id);
create index case_members_org_idx           on public.case_members (organization_id);
create index activity_logs_org_created_idx  on public.activity_logs (organization_id, created_at desc);
create index activity_logs_case_created_idx on public.activity_logs (case_id, created_at desc);
create index activity_logs_actor_idx        on public.activity_logs (actor_id);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create trigger organizations_updated_at        before update on public.organizations        for each row execute function private.set_updated_at();
create trigger departments_updated_at          before update on public.departments          for each row execute function private.set_updated_at();
create trigger profiles_updated_at             before update on public.profiles             for each row execute function private.set_updated_at();
create trigger organization_members_updated_at before update on public.organization_members for each row execute function private.set_updated_at();
create trigger cases_updated_at                before update on public.cases                for each row execute function private.set_updated_at();
create trigger case_members_updated_at         before update on public.case_members         for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Profile creation, linked to Supabase Auth.
-- Runs as the function owner so it can write profiles regardless of RLS.
-- Copies only email and a display name. Metadata from the signup request is
-- user-controlled, so nothing in it can grant a role, membership or admin.
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    nullif(left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''), 200), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

-- Keep profiles.email in step when a user changes their login email.
create or replace function private.handle_auth_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row execute function private.handle_auth_user_email_change();
