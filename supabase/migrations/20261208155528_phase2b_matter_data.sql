-- Phase 2b: matter data.
--
-- Tables: clients, vehicles, approvals, documents, document_chunks,
-- case_events, tasks, communications, notifications.
--
-- Rules enforced here (not in the UI):
-- * Every row is scoped to an organization; rows that belong to a matter carry
--   case_id with a composite FK, so a row can never point at another
--   organization's matter, client or document.
-- * Matter content follows matter access (can_access_case / can_edit_case).
-- * Outbound communications and documents can only reach "approved" through
--   an approval decided by someone with approvals.decide who is NOT the
--   requester. Content is locked while pending or approved. Only the server
--   (service role) can mark a communication sent.
-- * created_by / requested_by / decided_by are set by the database.
-- * Document chunks (AI search) are written only by the server and readable
--   only where the parent matter is readable.

create extension if not exists vector with schema extensions; -- harness:skip

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

-- True only while a trusted database routine (approval decision) is applying
-- its effect. The flag is transaction-local and cannot be set through the API.
create or replace function private.system_write()
returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce(current_setting('knight.system_write', true), '') = 'on';
$$;

-- Can a given user (not the caller) read a matter? Used by triggers to check
-- assignees and notification recipients. Not granted to API roles.
create or replace function private.user_can_access_case(target_user uuid, target_case uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.super_admins sa where sa.user_id = target_user)
      or exists (
        select 1
        from public.cases c
        join public.organization_members m
          on m.organization_id = c.organization_id and m.user_id = target_user and m.status = 'active'
        join public.organizations o on o.id = c.organization_id and o.status = 'active'
        join public.profiles p on p.id = target_user and p.status = 'active'
        where c.id = target_case
          and (
            m.role in ('owner', 'admin')
            or exists (select 1 from public.role_permissions rp
                       where rp.organization_id = c.organization_id and rp.role = m.role
                         and rp.permission = 'cases.view_all')
            or c.lead_attorney_id = target_user
            or exists (select 1 from public.case_members cm
                       where cm.case_id = c.id and cm.user_id = target_user)
          )
      );
$$;
revoke all on function private.user_can_access_case(uuid, uuid) from public;

-- Matters the caller can read, for set-based policies (AI search).
create or replace function private.accessible_case_ids()
returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select c.id from public.cases c where private.can_access_case(c.id);
$$;
revoke all on function private.accessible_case_ids() from public;
grant execute on function private.accessible_case_ids() to authenticated;

-- BEFORE trigger for rows that may belong to a matter: organization comes from
-- the matter, and a row never moves to another matter or organization.
create or replace function private.a_scope_to_case()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  case_org uuid;
begin
  if tg_op = 'UPDATE' then
    if new.organization_id is distinct from old.organization_id
       or new.case_id is distinct from old.case_id then
      raise exception 'A record cannot move to another organization or matter' using errcode = '42501';
    end if;
  end if;
  if new.case_id is not null then
    select c.organization_id into case_org from public.cases c where c.id = new.case_id;
    if case_org is null then
      raise exception 'Matter not found' using errcode = '23503';
    end if;
    new.organization_id := case_org;
  end if;
  return new;
end;
$$;

-- BEFORE trigger: created_by is the caller on insert and never changes.
create or replace function private.b_stamp_creator()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if private.is_end_user_request() then
      new.created_by := (select auth.uid());
    end if;
  else
    if new.organization_id is distinct from old.organization_id then
      raise exception 'A record cannot move to another organization' using errcode = '42501';
    end if;
    new.created_by := old.created_by;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.client_kind      as enum ('individual', 'business');
create type public.approval_status  as enum ('pending', 'approved', 'rejected', 'cancelled', 'expired');
create type public.approval_kind    as enum ('communication', 'document', 'filing', 'salesforce_write',
                                             'netdocuments_save', 'agent_action', 'other');
create type public.risk_level       as enum ('low', 'medium', 'high');
create type public.document_kind    as enum ('upload', 'draft', 'generated', 'template', 'knowledge');
create type public.document_status  as enum ('uploaded', 'processing', 'ready', 'failed', 'draft',
                                             'pending_approval', 'approved', 'rejected', 'archived');
create type public.ingest_status    as enum ('not_started', 'queued', 'processing', 'embedded', 'failed', 'skipped');
create type public.task_status      as enum ('open', 'in_progress', 'blocked', 'done', 'cancelled');
create type public.comm_channel     as enum ('email', 'sms', 'letter', 'phone_note', 'portal');
create type public.comm_direction   as enum ('outbound', 'inbound');
create type public.comm_status      as enum ('draft', 'pending_approval', 'approved', 'sending', 'sent',
                                             'failed', 'cancelled', 'received');

-- ---------------------------------------------------------------------------
-- clients
-- ---------------------------------------------------------------------------
create table public.clients (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id) on delete restrict,
  kind               public.client_kind not null default 'individual',
  display_name       text not null check (char_length(display_name) between 1 and 200),
  email              text check (email is null or email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  phone              text check (phone is null or char_length(phone) <= 40),
  address            text check (address is null or char_length(address) <= 500),
  preferred_contact  text not null default 'email' check (preferred_contact in ('email', 'phone', 'sms', 'mail')),
  notes              text,
  external_ref       text,           -- e.g. Salesforce Contact/Account id
  status             public.record_status not null default 'active',
  created_by         uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organization_id, id)
);
create index clients_org_name_idx   on public.clients (organization_id, display_name);
create index clients_created_by_idx on public.clients (created_by);

alter table public.cases add column client_id uuid;
alter table public.cases add constraint cases_client_fk
  foreign key (organization_id, client_id)
  references public.clients (organization_id, id) on delete set null (client_id);
create index cases_client_idx on public.cases (client_id);

-- Read a client: holders of clients.view_all, the creator, or anyone who can
-- read a matter for that client.
create or replace function private.can_access_client(target_client uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.is_super_admin()
      or exists (
        select 1 from public.clients cl
        where cl.id = target_client
          and (
            private.has_permission(cl.organization_id, 'clients.view_all')
            or (
              private.is_org_member(cl.organization_id)
              and (
                cl.created_by = (select auth.uid())
                or exists (select 1 from public.cases c
                           where c.client_id = cl.id and private.can_access_case(c.id))
              )
            )
          )
      );
$$;
revoke all on function private.can_access_client(uuid) from public;
grant execute on function private.can_access_client(uuid) to authenticated;

-- Linking a matter to a client would grant read access to the client, so the
-- person linking must already be able to read that client.
create or replace function private.guard_case_client()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.is_end_user_request() and new.client_id is not null
     and (tg_op = 'INSERT' or new.client_id is distinct from old.client_id)
     and not private.can_access_client(new.client_id) then
    raise exception 'You cannot link a client you are not allowed to see' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger cases_client_guard before insert or update of client_id on public.cases
  for each row execute function private.guard_case_client();

create trigger clients_b_stamp     before insert or update on public.clients for each row execute function private.b_stamp_creator();
create trigger clients_updated_at  before update on public.clients for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- vehicles (lemon law / auto matters)
-- ---------------------------------------------------------------------------
create table public.vehicles (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  case_id          uuid not null,
  year             int check (year is null or year between 1900 and 2100),
  make             text check (make is null or char_length(make) <= 100),
  model            text check (model is null or char_length(model) <= 100),
  vin              text check (vin is null or vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  mileage          int check (mileage is null or mileage >= 0),
  purchase_date    date,
  purchase_price   numeric(12, 2) check (purchase_price is null or purchase_price >= 0),
  warranty_status  text,
  notes            text,
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete cascade
);
create index vehicles_case_idx on public.vehicles (case_id);
create index vehicles_org_idx  on public.vehicles (organization_id);
create index vehicles_vin_idx  on public.vehicles (organization_id, vin);

create trigger vehicles_a_scope    before insert or update on public.vehicles for each row execute function private.a_scope_to_case();
create trigger vehicles_b_stamp    before insert or update on public.vehicles for each row execute function private.b_stamp_creator();
create trigger vehicles_updated_at before update on public.vehicles for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- approvals: the human-in-the-loop gate for consequential actions
-- ---------------------------------------------------------------------------
create table public.approvals (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  case_id          uuid,
  kind             public.approval_kind not null,
  title            text not null check (char_length(title) between 1 and 300),
  summary          text,
  entity_type      text,
  entity_id        uuid,
  payload          jsonb not null default '{}'::jsonb,   -- exactly what will be executed
  risk_level       public.risk_level not null default 'medium',
  status           public.approval_status not null default 'pending',
  requested_by     uuid references public.profiles (id) on delete set null,
  requested_via    text not null default 'user' check (requested_via in ('user', 'agent', 'workflow', 'integration')),
  decided_by       uuid references public.profiles (id) on delete set null,
  decided_at       timestamptz,
  decision_note    text,
  expires_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete cascade,
  check ((status in ('approved', 'rejected', 'cancelled')) = (decided_at is not null))
);
create index approvals_org_status_idx on public.approvals (organization_id, status, created_at desc);
create index approvals_case_idx       on public.approvals (case_id);
create index approvals_entity_idx     on public.approvals (entity_type, entity_id);
create index approvals_requested_idx  on public.approvals (requested_by);

-- Who may decide: approvals.decide, matter access, and never the requester.
create or replace function private.can_decide_approval(target uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.approvals a
    where a.id = target
      and a.requested_by is distinct from (select auth.uid())
      and private.has_permission(a.organization_id, 'approvals.decide')
      and (a.case_id is null or private.can_access_case(a.case_id))
  );
$$;
revoke all on function private.can_decide_approval(uuid) from public;
grant execute on function private.can_decide_approval(uuid) to authenticated;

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
create trigger approvals_a_scope    before insert or update on public.approvals for each row execute function private.a_scope_to_case();
create trigger approvals_guard      before insert or update on public.approvals for each row execute function private.guard_approval_change();
create trigger approvals_updated_at before update on public.approvals for each row execute function private.set_updated_at();

-- Create a pending approval as the caller. Used by triggers below.
create or replace function private.request_approval(
  org uuid, target_case uuid, k public.approval_kind, t text, etype text, eid uuid, body jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  perform set_config('knight.system_write', 'on', true);
  insert into public.approvals (organization_id, case_id, kind, title, entity_type, entity_id, payload,
                                requested_by, requested_via, status)
  values (org, target_case, k, left(t, 300), etype, eid, coalesce(body, '{}'::jsonb),
          (select auth.uid()), 'user', 'pending')
  returning id into new_id;
  perform set_config('knight.system_write', 'off', true);
  return new_id;
end;
$$;
revoke all on function private.request_approval(uuid, uuid, public.approval_kind, text, text, uuid, jsonb) from public;

-- ---------------------------------------------------------------------------
-- documents
-- ---------------------------------------------------------------------------
create table public.documents (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations (id) on delete cascade,
  case_id             uuid,           -- null = firm knowledge (templates, policies)
  kind                public.document_kind not null default 'upload',
  title               text not null check (char_length(title) between 1 and 300),
  file_name           text check (file_name is null or char_length(file_name) <= 255),
  mime_type           text,
  size_bytes          bigint check (size_bytes is null or size_bytes >= 0),
  storage_bucket      text,
  storage_path        text,
  source              text not null default 'upload'
                      check (source in ('upload', 'ai', 'netdocuments', 'salesforce', 'email', 'import')),
  external_id         text,           -- e.g. NetDocuments document id
  category            text,
  content             text,           -- body of drafts/generated documents
  extracted           jsonb not null default '{}'::jsonb,   -- entities, dates, amounts
  status              public.document_status not null default 'uploaded',
  ingest_status       public.ingest_status not null default 'not_started',
  ingest_error        text,
  page_count          int check (page_count is null or page_count >= 0),
  checksum_sha256     text check (checksum_sha256 is null or checksum_sha256 ~ '^[0-9a-f]{64}$'),
  version             int not null default 1 check (version >= 1),
  parent_document_id  uuid references public.documents (id) on delete set null,
  approval_id         uuid,
  ai_generated        boolean not null default false,
  created_by          uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (organization_id, id),
  unique (storage_bucket, storage_path),
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete cascade,
  foreign key (organization_id, approval_id)
    references public.approvals (organization_id, id) on delete set null (approval_id),
  check ((storage_bucket is null) = (storage_path is null)),
  -- files in the legal-documents bucket must live under {organization}/{matter}/
  check (storage_bucket is distinct from 'legal-documents'
         or (case_id is not null and storage_path like organization_id::text || '/' || case_id::text || '/%'))
);
create index documents_org_case_idx   on public.documents (organization_id, case_id, created_at desc);
create index documents_case_idx       on public.documents (case_id);
create index documents_ingest_idx     on public.documents (ingest_status) where ingest_status in ('queued', 'processing');
create index documents_parent_idx     on public.documents (parent_document_id);
create index documents_created_by_idx on public.documents (created_by);
create index documents_approval_idx   on public.documents (approval_id);

create or replace function private.guard_document_change()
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
    -- processing results are written by the server
    new.ingest_status := 'not_started';
    new.ingest_error  := null;
    new.extracted     := '{}'::jsonb;
    new.page_count    := null;
    new.approval_id   := null;
    if new.status not in ('uploaded', 'draft', 'pending_approval') then
      raise exception 'New documents start as uploaded, draft or pending approval' using errcode = '42501';
    end if;
  else
    new.ingest_status := old.ingest_status;
    new.ingest_error  := old.ingest_error;
    new.extracted     := old.extracted;
    new.page_count    := old.page_count;
    new.approval_id   := old.approval_id;
    new.version       := old.version;

    if new.status is distinct from old.status and new.status in ('approved', 'rejected', 'processing', 'ready', 'failed') then
      raise exception 'Only an approval decision or the server can set status %', new.status using errcode = '42501';
    end if;
    if old.status in ('pending_approval', 'approved')
       and (new.title is distinct from old.title or new.content is distinct from old.content
            or new.storage_path is distinct from old.storage_path or new.file_name is distinct from old.file_name) then
      raise exception 'This document is locked while pending or approved; move it back to draft first' using errcode = '42501';
    end if;
    -- leaving pending: withdraw the request
    if old.status = 'pending_approval' and new.status <> 'pending_approval' and old.approval_id is not null then
      perform set_config('knight.system_write', 'on', true);
      update public.approvals set status = 'cancelled', decided_by = (select auth.uid()), decided_at = now()
       where id = old.approval_id and status = 'pending';
      perform set_config('knight.system_write', 'off', true);
      new.approval_id := null;
    end if;
    if old.status = 'approved' and new.status <> 'approved' then
      new.approval_id := null;
    end if;
  end if;

  if new.status = 'pending_approval' and (tg_op = 'INSERT' or old.status <> 'pending_approval') then
    new.approval_id := private.request_approval(
      new.organization_id, new.case_id, 'document', 'Approve document: ' || new.title,
      'document', new.id, jsonb_build_object('title', new.title, 'storage_path', new.storage_path,
                                             'content_sha256', encode(sha256(convert_to(coalesce(new.content, ''), 'UTF8')), 'hex')));
  end if;
  return new;
end;
$$;

create trigger documents_a_scope    before insert or update on public.documents for each row execute function private.a_scope_to_case();
create trigger documents_b_stamp    before insert or update on public.documents for each row execute function private.b_stamp_creator();
create trigger documents_c_guard    before insert or update on public.documents for each row execute function private.guard_document_change();
create trigger documents_updated_at before update on public.documents for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- document_chunks: text + embeddings for AI search (server-written)
-- ---------------------------------------------------------------------------
create table public.document_chunks (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  document_id      uuid not null,
  case_id          uuid,
  chunk_index      int not null check (chunk_index >= 0),
  content          text not null,
  token_count      int check (token_count is null or token_count >= 0),
  page_from        int,
  page_to          int,
  embedding        extensions.vector(384),
  embedding_model  text,
  metadata         jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now(),
  unique (document_id, chunk_index),
  foreign key (organization_id, document_id) references public.documents (organization_id, id) on delete cascade,
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete cascade
);
create index document_chunks_document_idx on public.document_chunks (document_id);
create index document_chunks_org_case_idx on public.document_chunks (organization_id, case_id);
create index document_chunks_embedding_idx on public.document_chunks using hnsw (embedding extensions.vector_cosine_ops); -- harness:skip

-- organization and matter always come from the parent document
create or replace function private.scope_chunk_to_document()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select d.organization_id, d.case_id into new.organization_id, new.case_id
  from public.documents d where d.id = new.document_id;
  if new.organization_id is null then
    raise exception 'Document not found' using errcode = '23503';
  end if;
  return new;
end;
$$;
create trigger document_chunks_scope before insert or update on public.document_chunks
  for each row execute function private.scope_chunk_to_document();

-- Semantic search. SECURITY INVOKER: the caller's RLS on document_chunks
-- decides what can be returned, so results never include a document the
-- caller cannot read.
create or replace function public.match_document_chunks(
  query_embedding extensions.vector(384),
  match_count int default 8,
  org uuid default null,
  filter_case uuid default null)
returns table (chunk_id uuid, document_id uuid, case_id uuid, chunk_index int,
               content text, page_from int, page_to int, similarity float8)
language sql stable security invoker
set search_path = ''
as $$
  select dc.id, dc.document_id, dc.case_id, dc.chunk_index, dc.content, dc.page_from, dc.page_to,
         1 - (dc.embedding operator(extensions.<=>) query_embedding) as similarity
  from public.document_chunks dc
  where dc.embedding is not null
    and (org is null or dc.organization_id = org)
    and (filter_case is null or dc.case_id = filter_case)
  order by dc.embedding operator(extensions.<=>) query_embedding
  limit least(greatest(match_count, 1), 50);
$$;
revoke all on function public.match_document_chunks(extensions.vector(384), int, uuid, uuid) from public, anon;
grant execute on function public.match_document_chunks(extensions.vector(384), int, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- case_events (matter timeline)
-- ---------------------------------------------------------------------------
create table public.case_events (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations (id) on delete cascade,
  case_id             uuid not null,
  event_date          date not null,
  event_type          text not null check (char_length(event_type) between 1 and 50),
  title               text not null check (char_length(title) between 1 and 300),
  description         text,
  source              text not null default 'manual'
                      check (source in ('manual', 'document', 'ai', 'email', 'court', 'integration')),
  source_document_id  uuid,
  is_deadline         boolean not null default false,
  created_by          uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete cascade,
  foreign key (organization_id, source_document_id)
    references public.documents (organization_id, id) on delete set null (source_document_id)
);
create index case_events_case_date_idx on public.case_events (case_id, event_date);
create index case_events_deadline_idx  on public.case_events (organization_id, event_date) where is_deadline;
create index case_events_source_doc_idx on public.case_events (source_document_id);

create trigger case_events_a_scope    before insert or update on public.case_events for each row execute function private.a_scope_to_case();
create trigger case_events_b_stamp    before insert or update on public.case_events for each row execute function private.b_stamp_creator();
create trigger case_events_updated_at before update on public.case_events for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- tasks
-- ---------------------------------------------------------------------------
create table public.tasks (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  case_id          uuid,
  title            text not null check (char_length(title) between 1 and 300),
  description      text,
  status           public.task_status not null default 'open',
  priority         public.case_priority not null default 'medium',
  due_date         date,
  assignee_id      uuid references public.profiles (id) on delete set null,
  source           text not null default 'manual' check (source in ('manual', 'ai_agent', 'workflow')),
  completed_at     timestamptz,
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete cascade
);
create index tasks_org_status_idx on public.tasks (organization_id, status, due_date);
create index tasks_case_idx       on public.tasks (case_id);
create index tasks_assignee_idx   on public.tasks (assignee_id) where status not in ('done', 'cancelled');
create index tasks_created_by_idx on public.tasks (created_by);

-- Manage = edit any field. Assignees who cannot manage may only move status.
create or replace function private.can_manage_task(org uuid, target_case uuid, creator uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.is_org_admin(org)
      or (private.has_permission(org, 'tasks.manage')
          and case when target_case is null then creator = (select auth.uid())
                   else private.can_edit_case(target_case) end);
$$;
revoke all on function private.can_manage_task(uuid, uuid, uuid) from public;
grant execute on function private.can_manage_task(uuid, uuid, uuid) to authenticated;

create or replace function private.guard_task_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    if not exists (select 1 from public.organization_members m
                   where m.organization_id = new.organization_id and m.user_id = new.assignee_id and m.status = 'active') then
      raise exception 'Assignee must be an active member of the organization' using errcode = '23514';
    end if;
    if new.case_id is not null and not private.user_can_access_case(new.assignee_id, new.case_id) then
      raise exception 'Assignee must have access to the matter; add them to it first' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE' and private.is_end_user_request()
     and not private.can_manage_task(old.organization_id, old.case_id, old.created_by) then
    -- assignee path: only status may change
    if new.title is distinct from old.title or new.description is distinct from old.description
       or new.priority is distinct from old.priority or new.due_date is distinct from old.due_date
       or new.assignee_id is distinct from old.assignee_id or new.source is distinct from old.source then
      raise exception 'As assignee you can only change the task status' using errcode = '42501';
    end if;
  end if;

  if tg_op = 'INSERT' and private.is_end_user_request() then
    new.source := 'manual';
  elsif tg_op = 'UPDATE' then
    new.source := old.source;
  end if;

  if new.status = 'done' then
    new.completed_at := coalesce(new.completed_at, now());
  else
    new.completed_at := null;
  end if;
  return new;
end;
$$;
create trigger tasks_a_scope    before insert or update on public.tasks for each row execute function private.a_scope_to_case();
create trigger tasks_b_stamp    before insert or update on public.tasks for each row execute function private.b_stamp_creator();
create trigger tasks_c_guard    before insert or update on public.tasks for each row execute function private.guard_task_change();
create trigger tasks_updated_at before update on public.tasks for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- communications
-- ---------------------------------------------------------------------------
create table public.communications (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations (id) on delete cascade,
  case_id              uuid not null,
  client_id            uuid,
  channel              public.comm_channel not null default 'email',
  direction            public.comm_direction not null default 'outbound',
  subject              text check (subject is null or char_length(subject) <= 300),
  body                 text,
  to_address           text,
  from_address         text,
  status               public.comm_status not null default 'draft',
  approval_id          uuid,
  ai_generated         boolean not null default false,
  sent_at              timestamptz,
  external_message_id  text,
  error                text,
  created_by           uuid references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete cascade,
  foreign key (organization_id, client_id) references public.clients (organization_id, id) on delete set null (client_id),
  foreign key (organization_id, approval_id)
    references public.approvals (organization_id, id) on delete set null (approval_id),
  check (status <> 'received' or direction = 'inbound'),
  check (direction <> 'inbound' or status in ('received', 'cancelled'))
);
create index communications_case_idx     on public.communications (case_id, created_at desc);
create index communications_org_status_idx on public.communications (organization_id, status);
create index communications_client_idx   on public.communications (client_id);
create index communications_approval_idx on public.communications (approval_id);
create index communications_created_by_idx on public.communications (created_by);

create or replace function private.guard_communication_change()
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
    new.sent_at := null;
    new.external_message_id := null;
    new.error := null;
    new.approval_id := null;
    if (new.direction = 'outbound' and new.status not in ('draft', 'pending_approval'))
       or (new.direction = 'inbound' and new.status <> 'received') then
      raise exception 'New outbound messages start as draft or pending approval' using errcode = '42501';
    end if;
  else
    new.sent_at := old.sent_at;
    new.external_message_id := old.external_message_id;
    new.error := old.error;
    new.approval_id := old.approval_id;
    new.direction := old.direction;

    if new.status is distinct from old.status then
      if old.status in ('sending', 'sent', 'received', 'cancelled') then
        raise exception 'This message can no longer change status' using errcode = '42501';
      end if;
      if new.status not in ('draft', 'pending_approval', 'cancelled') then
        raise exception 'Status % is set by an approval or by the sending service', new.status using errcode = '42501';
      end if;
    end if;

    if old.status not in ('draft', 'failed')
       and (new.subject is distinct from old.subject or new.body is distinct from old.body
            or new.to_address is distinct from old.to_address or new.channel is distinct from old.channel
            or new.client_id is distinct from old.client_id or new.from_address is distinct from old.from_address) then
      raise exception 'Message content is locked while pending or approved; move it back to draft first' using errcode = '42501';
    end if;

    -- leaving pending: withdraw the request; leaving approved: the approval no longer applies
    if old.status = 'pending_approval' and new.status <> 'pending_approval' and old.approval_id is not null then
      perform set_config('knight.system_write', 'on', true);
      update public.approvals set status = 'cancelled', decided_by = (select auth.uid()), decided_at = now()
       where id = old.approval_id and status = 'pending';
      perform set_config('knight.system_write', 'off', true);
      new.approval_id := null;
    elsif old.status = 'approved' and new.status <> 'approved' then
      new.approval_id := null;
    end if;
  end if;

  if new.status = 'pending_approval' and (tg_op = 'INSERT' or old.status <> 'pending_approval') then
    new.approval_id := private.request_approval(
      new.organization_id, new.case_id, 'communication',
      'Send ' || new.channel::text || coalesce(': ' || new.subject, ''),
      'communication', new.id,
      jsonb_build_object('channel', new.channel, 'to', new.to_address, 'from', new.from_address,
                         'subject', new.subject, 'body', new.body, 'client_id', new.client_id));
  end if;
  return new;
end;
$$;
create trigger communications_a_scope    before insert or update on public.communications for each row execute function private.a_scope_to_case();
create trigger communications_b_stamp    before insert or update on public.communications for each row execute function private.b_stamp_creator();
create trigger communications_c_guard    before insert or update on public.communications for each row execute function private.guard_communication_change();
create trigger communications_updated_at before update on public.communications for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- notifications (written by the database and the server only)
-- ---------------------------------------------------------------------------
create table public.notifications (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  type             text not null check (char_length(type) between 1 and 100),
  title            text not null check (char_length(title) between 1 and 300),
  body             text,
  link             text check (link is null or link ~ '^/[^/]'),   -- in-app paths only
  entity_type      text,
  entity_id        uuid,
  read_at          timestamptz,
  created_at       timestamptz not null default now()
);
create index notifications_user_unread_idx on public.notifications (user_id, created_at desc) where read_at is null;
create index notifications_user_idx        on public.notifications (user_id, created_at desc);
create index notifications_org_idx         on public.notifications (organization_id);

create or replace function private.guard_notification_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.is_end_user_request()
     and (new.user_id is distinct from old.user_id or new.organization_id is distinct from old.organization_id
          or new.type is distinct from old.type or new.title is distinct from old.title
          or new.body is distinct from old.body or new.link is distinct from old.link
          or new.entity_type is distinct from old.entity_type or new.entity_id is distinct from old.entity_id
          or new.created_at is distinct from old.created_at) then
    raise exception 'Only read status can be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger notifications_guard before update on public.notifications
  for each row execute function private.guard_notification_update();

-- ---------------------------------------------------------------------------
-- Approval side effects: notify, apply the decision, audit.
-- ---------------------------------------------------------------------------
create or replace function private.on_approval_requested()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (organization_id, user_id, type, title, body, link, entity_type, entity_id)
  select new.organization_id, m.user_id, 'approval.requested', 'Approval needed: ' || left(new.title, 280),
         new.summary, '/approvals', 'approval', new.id
  from public.organization_members m
  where m.organization_id = new.organization_id
    and m.status = 'active'
    and m.user_id is distinct from new.requested_by
    and (m.role in ('owner', 'admin')
         or exists (select 1 from public.role_permissions rp
                    where rp.organization_id = m.organization_id and rp.role = m.role
                      and rp.permission = 'approvals.decide'))
    and (new.case_id is null or private.user_can_access_case(m.user_id, new.case_id));

  insert into public.activity_logs (organization_id, case_id, actor_id, action, entity_type, entity_id, details)
  values (new.organization_id, new.case_id, new.requested_by, 'approval.requested', 'approval', new.id,
          jsonb_build_object('kind', new.kind, 'entity_type', new.entity_type, 'entity_id', new.entity_id));
  return null;
end;
$$;
create trigger approvals_requested after insert on public.approvals
  for each row execute function private.on_approval_requested();

create or replace function private.on_approval_decided()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = old.status then
    return null;
  end if;

  -- A withdrawal started by the communication/document itself (its guard turns
  -- system_write on) already handles that row; touching it here would update
  -- the same row twice in one command.
  if new.status = 'cancelled' and private.system_write() then
    insert into public.activity_logs (organization_id, case_id, actor_id, action, entity_type, entity_id)
    values (new.organization_id, new.case_id, new.decided_by, 'approval.withdrawn', 'approval', new.id);
    return null;
  end if;

  perform set_config('knight.system_write', 'on', true);
  if new.entity_type = 'communication' and new.entity_id is not null then
    update public.communications c
       set status = case new.status when 'approved' then 'approved'::public.comm_status
                                    else 'draft'::public.comm_status end,
           approval_id = case new.status when 'approved' then new.id else null end
     where c.id = new.entity_id and c.approval_id = new.id and c.status = 'pending_approval';
  elsif new.entity_type = 'document' and new.entity_id is not null then
    update public.documents d
       set status = case new.status when 'approved' then 'approved'::public.document_status
                                    when 'rejected' then 'rejected'::public.document_status
                                    else 'draft'::public.document_status end,
           approval_id = case new.status when 'approved' then new.id else null end
     where d.id = new.entity_id and d.approval_id = new.id and d.status = 'pending_approval';
  end if;
  perform set_config('knight.system_write', 'off', true);

  if new.requested_by is not null and new.requested_by is distinct from new.decided_by
     and new.status in ('approved', 'rejected') then
    insert into public.notifications (organization_id, user_id, type, title, link, entity_type, entity_id)
    values (new.organization_id, new.requested_by, 'approval.' || new.status::text,
            initcap(new.status::text) || ': ' || left(new.title, 280), '/approvals', 'approval', new.id);
  end if;

  insert into public.activity_logs (organization_id, case_id, actor_id, action, entity_type, entity_id, details)
  values (new.organization_id, new.case_id, new.decided_by, 'approval.' || new.status::text, 'approval', new.id,
          jsonb_build_object('kind', new.kind, 'note', new.decision_note));
  return null;
end;
$$;
create trigger approvals_decided after update of status on public.approvals
  for each row execute function private.on_approval_decided();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.clients         enable row level security;
alter table public.vehicles        enable row level security;
alter table public.approvals       enable row level security;
alter table public.documents       enable row level security;
alter table public.document_chunks enable row level security;
alter table public.case_events     enable row level security;
alter table public.tasks           enable row level security;
alter table public.communications  enable row level security;
alter table public.notifications   enable row level security;

-- clients
create policy "clients: authorized read" on public.clients for select to authenticated
  using (private.can_access_client(id)
         or (created_by = (select auth.uid()) and private.is_org_member(organization_id)));
create policy "clients: managers insert" on public.clients for insert to authenticated
  with check (private.has_permission(organization_id, 'clients.manage'));
create policy "clients: managers update" on public.clients for update to authenticated
  using (private.has_permission(organization_id, 'clients.manage') and private.can_access_client(id))
  with check (private.has_permission(organization_id, 'clients.manage'));
create policy "clients: admins delete" on public.clients for delete to authenticated
  using (private.is_super_admin() or private.is_org_admin(organization_id));

-- vehicles
create policy "vehicles: case readers" on public.vehicles for select to authenticated
  using (private.can_access_case(case_id));
create policy "vehicles: case editors insert" on public.vehicles for insert to authenticated
  with check (private.can_edit_case(case_id));
create policy "vehicles: case editors update" on public.vehicles for update to authenticated
  using (private.can_edit_case(case_id)) with check (private.can_edit_case(case_id));
create policy "vehicles: case editors delete" on public.vehicles for delete to authenticated
  using (private.can_edit_case(case_id));

-- approvals
create policy "approvals: requester, deciders and case readers" on public.approvals for select to authenticated
  using (
    requested_by = (select auth.uid())
    or private.is_super_admin()
    or private.is_org_admin(organization_id)
    or (case_id is not null and private.can_access_case(case_id))
    or (case_id is null and private.has_permission(organization_id, 'approvals.decide'))
  );
create policy "approvals: members request" on public.approvals for insert to authenticated
  with check (private.is_org_member(organization_id)
              and (case_id is null or private.can_access_case(case_id)));
create policy "approvals: decide or cancel" on public.approvals for update to authenticated
  using (requested_by = (select auth.uid()) or private.is_org_admin(organization_id)
         or private.can_decide_approval(id))
  with check (requested_by = (select auth.uid()) or private.is_org_admin(organization_id)
              or private.has_permission(organization_id, 'approvals.decide'));

-- documents
create policy "documents: matter readers and knowledge readers" on public.documents for select to authenticated
  using (
    (case_id is not null and private.can_access_case(case_id))
    or (case_id is null and private.has_permission(organization_id, 'knowledge.view'))
  );
create policy "documents: uploaders insert" on public.documents for insert to authenticated
  with check (
    (case_id is not null and private.can_edit_case(case_id) and private.has_permission(organization_id, 'documents.upload'))
    or (case_id is null and private.has_permission(organization_id, 'knowledge.manage'))
  );
create policy "documents: uploaders update" on public.documents for update to authenticated
  using (
    (case_id is not null and private.can_edit_case(case_id) and private.has_permission(organization_id, 'documents.upload'))
    or (case_id is null and private.has_permission(organization_id, 'knowledge.manage'))
  )
  with check (
    (case_id is not null and private.can_edit_case(case_id) and private.has_permission(organization_id, 'documents.upload'))
    or (case_id is null and private.has_permission(organization_id, 'knowledge.manage'))
  );
create policy "documents: admins delete" on public.documents for delete to authenticated
  using (private.is_super_admin() or private.is_org_admin(organization_id));

-- document_chunks (read only for users)
create policy "document_chunks: readers of the parent document" on public.document_chunks for select to authenticated
  using (
    (case_id is not null and case_id in (select private.accessible_case_ids()))
    or (case_id is null and private.has_permission(organization_id, 'knowledge.view'))
  );

-- case_events
create policy "case_events: case readers" on public.case_events for select to authenticated
  using (private.can_access_case(case_id));
create policy "case_events: case editors insert" on public.case_events for insert to authenticated
  with check (private.can_edit_case(case_id));
create policy "case_events: case editors update" on public.case_events for update to authenticated
  using (private.can_edit_case(case_id)) with check (private.can_edit_case(case_id));
create policy "case_events: case editors delete" on public.case_events for delete to authenticated
  using (private.can_edit_case(case_id));

-- tasks
create policy "tasks: matter readers, assignee, creator" on public.tasks for select to authenticated
  using (
    assignee_id = (select auth.uid())
    or (case_id is not null and private.can_access_case(case_id))
    or (case_id is null and (created_by = (select auth.uid()) or private.is_org_admin(organization_id)))
  );
create policy "tasks: managers insert" on public.tasks for insert to authenticated
  with check (private.has_permission(organization_id, 'tasks.manage')
              and (case_id is null or private.can_edit_case(case_id)));
create policy "tasks: managers and assignee update" on public.tasks for update to authenticated
  using (assignee_id = (select auth.uid()) or private.can_manage_task(organization_id, case_id, created_by))
  with check (assignee_id = (select auth.uid()) or private.can_manage_task(organization_id, case_id, created_by));
create policy "tasks: managers delete" on public.tasks for delete to authenticated
  using (private.can_manage_task(organization_id, case_id, created_by));

-- communications
create policy "communications: case readers" on public.communications for select to authenticated
  using (private.can_access_case(case_id));
create policy "communications: drafters insert" on public.communications for insert to authenticated
  with check (private.can_edit_case(case_id) and private.has_permission(organization_id, 'communications.draft'));
create policy "communications: drafters update" on public.communications for update to authenticated
  using (private.can_edit_case(case_id) and private.has_permission(organization_id, 'communications.draft'))
  with check (private.can_edit_case(case_id) and private.has_permission(organization_id, 'communications.draft'));
create policy "communications: admins delete" on public.communications for delete to authenticated
  using (private.is_super_admin() or private.is_org_admin(organization_id));

-- notifications
create policy "notifications: own" on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy "notifications: mark own read" on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "notifications: delete own" on public.notifications for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Grants (this project does not expose tables automatically)
-- ---------------------------------------------------------------------------
revoke all on public.clients, public.vehicles, public.approvals, public.documents, public.document_chunks,
              public.case_events, public.tasks, public.communications, public.notifications from anon;

grant select, insert, update, delete on public.clients        to authenticated;
grant select, insert, update, delete on public.vehicles       to authenticated;
grant select, insert, update         on public.approvals      to authenticated;  -- never deleted: audit
grant select, insert, update, delete on public.documents      to authenticated;
grant select                         on public.document_chunks to authenticated; -- server writes
grant select, insert, update, delete on public.case_events    to authenticated;
grant select, insert, update, delete on public.tasks          to authenticated;
grant select, insert, update, delete on public.communications to authenticated;
grant select, update, delete         on public.notifications  to authenticated;  -- server inserts
