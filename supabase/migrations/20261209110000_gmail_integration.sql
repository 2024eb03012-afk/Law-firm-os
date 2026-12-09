-- Gmail integration: each team member connects their own Google account and
-- sends case email through the Gmail API, after attorney approval.
--
-- The Gmail work itself (OAuth, token refresh, sending) runs in Edge Functions
-- and the shared worker. This migration adds:
--
-- 1. Permission email.send: connect your own Gmail and send approved case
--    email through it. Roles that draft communications get it by default.
-- 2. public.email_connections: one Gmail connection per member per
--    organization. Metadata only; written by the server only.
-- 3. private.email_connection_tokens: the refresh token, AES-256-GCM
--    encrypted by the Edge Functions with a key kept in Edge Function Secrets.
--    No API role can read it.
-- 4. private.gmail_oauth_states: short-lived OAuth state, PKCE verifier and
--    nonce, deleted on first use.
-- 5. public.email_logs: every OAuth, refresh and send event with its Gmail
--    message id or error. No message contents.
-- 6. communications: Cc, Bcc, attachments (snapshots of case documents),
--    send_via = 'gmail', a per-user idempotency key, and the send queue fields.
-- 7. The communication guard now also locks Cc, Bcc and attachments, sets the
--    sender from the composer's own Gmail connection, and lets only the
--    composer change a Gmail message (no one sends through another person's
--    mailbox). The approval payload carries everything that will be sent.
-- 8. Approved Gmail messages are queued and the worker is woken; the worker
--    claims them with private.email_claim_sends. A send whose result is
--    unknown is never retried automatically.

-- ---------------------------------------------------------------------------
-- 1. Permission
-- ---------------------------------------------------------------------------
insert into public.permissions (key, category, description) values
  ('email.send', 'Communications', 'Connect your own Gmail and send approved case email through it')
on conflict (key) do nothing;

insert into private.default_role_permissions (role, permission) values
  ('attorney', 'email.send'), ('paralegal', 'email.send'),
  ('intake_specialist', 'email.send'), ('operations_manager', 'email.send')
on conflict do nothing;

insert into public.role_permissions (organization_id, role, permission)
select o.id, d.role, d.permission
  from public.organizations o
  join private.default_role_permissions d on d.permission = 'email.send'
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Connections (metadata only)
-- ---------------------------------------------------------------------------
create table public.email_connections (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  provider          text not null default 'gmail' check (provider = 'gmail'),
  email_address     text check (email_address is null or char_length(email_address) <= 320),
  google_subject    text check (google_subject is null or char_length(google_subject) <= 255),
  scopes            text[] not null default '{}',
  status            text not null default 'pending'
                    check (status in ('pending', 'connected', 'error', 'revoked', 'disconnected')),
  last_error        text check (last_error is null or char_length(last_error) <= 1000),
  connected_at      timestamptz,
  last_refreshed_at timestamptz,
  last_used_at      timestamptz,
  disconnected_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organization_id, user_id, provider),
  unique (organization_id, id)
);
create index email_connections_user_idx on public.email_connections (user_id);
create trigger email_connections_updated_at before update on public.email_connections
  for each row execute function private.set_updated_at();

alter table public.email_connections enable row level security;
-- Members see their own connection; administrators see the organization's (no tokens are here).
create policy "email_connections: own or integration admins" on public.email_connections for select to authenticated
  using ((user_id = (select auth.uid()) and private.is_org_member(organization_id))
         or private.has_permission(organization_id, 'integrations.manage'));
revoke all on public.email_connections from anon, authenticated;
grant select on public.email_connections to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Encrypted refresh tokens (server only)
-- ---------------------------------------------------------------------------
create table private.email_connection_tokens (
  connection_id  uuid primary key references public.email_connections (id) on delete cascade,
  refresh_token  text not null check (refresh_token like 'v1:%'),   -- v1:<key id>:<iv>:<ciphertext>
  updated_at     timestamptz not null default now()
);
alter table private.email_connection_tokens enable row level security;
revoke all on private.email_connection_tokens from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. OAuth state
-- ---------------------------------------------------------------------------
create table private.gmail_oauth_states (
  state            text primary key check (char_length(state) between 32 and 128),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  code_verifier    text not null check (char_length(code_verifier) between 43 and 128),
  nonce            text not null check (char_length(nonce) between 16 and 128),
  return_to        text not null,
  expires_at       timestamptz not null default now() + interval '10 minutes',
  created_at       timestamptz not null default now()
);
create index gmail_oauth_states_user_idx on private.gmail_oauth_states (user_id);
create index gmail_oauth_states_org_idx on private.gmail_oauth_states (organization_id);
alter table private.gmail_oauth_states enable row level security;
revoke all on private.gmail_oauth_states from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. communications: Gmail fields (added before the log table refers to it)
-- ---------------------------------------------------------------------------
alter table public.communications
  add column cc_address           text check (cc_address is null or char_length(cc_address) <= 4000),
  add column bcc_address          text check (bcc_address is null or char_length(bcc_address) <= 4000),
  add column attachments          jsonb not null default '[]'::jsonb check (jsonb_typeof(attachments) = 'array'),
  add column send_via             text check (send_via is null or send_via = 'gmail'),
  add column idempotency_key      text check (idempotency_key is null or idempotency_key ~ '^[A-Za-z0-9_-]{16,100}$'),
  add column provider_thread_id   text,
  add column send_attempts        integer not null default 0,
  add column next_attempt_at      timestamptz,
  add column lease_expires_at     timestamptz,
  add column sender_connection_id uuid references public.email_connections (id) on delete set null,
  add column send_result_unknown  boolean not null default false;
create unique index communications_idempotency_idx on public.communications (created_by, idempotency_key)
  where idempotency_key is not null;
create index communications_send_queue_idx on public.communications (next_attempt_at)
  where send_via = 'gmail' and status in ('approved', 'sending');
create index communications_sender_connection_idx on public.communications (sender_connection_id);
-- Gmail messages are email only.
alter table public.communications
  add constraint communications_gmail_is_email check (send_via is null or (channel = 'email' and direction = 'outbound'));

-- ---------------------------------------------------------------------------
-- 5. Logs
-- ---------------------------------------------------------------------------
create table public.email_logs (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  user_id           uuid references public.profiles (id) on delete set null,
  connection_id     uuid references public.email_connections (id) on delete set null,
  communication_id  uuid references public.communications (id) on delete set null,
  event             text not null check (event in ('oauth_started', 'connected', 'connect_failed', 'token_refreshed',
                                                   'token_refresh_failed', 'send', 'disconnected')),
  status            text not null check (status in ('succeeded', 'failed', 'denied', 'retrying', 'unknown')),
  attempt           integer,
  http_status       integer,
  gmail_message_id  text,
  gmail_thread_id   text,
  error             text check (error is null or char_length(error) <= 2000),
  details           jsonb not null default '{}'::jsonb,
  duration_ms       integer,
  created_at        timestamptz not null default now()
);
create index email_logs_org_idx on public.email_logs (organization_id, created_at desc);
create index email_logs_user_idx on public.email_logs (user_id, created_at desc);
create index email_logs_connection_idx on public.email_logs (connection_id);
create index email_logs_communication_idx on public.email_logs (communication_id);

alter table public.email_logs enable row level security;
create policy "email_logs: own, integration admins and auditors" on public.email_logs for select to authenticated
  using ((user_id = (select auth.uid()) and private.is_org_member(organization_id))
         or private.has_permission(organization_id, 'integrations.manage')
         or private.has_permission(organization_id, 'audit.view'));
revoke all on public.email_logs from anon, authenticated;
grant select on public.email_logs to authenticated;

-- ---------------------------------------------------------------------------
-- 7. The communication guard
-- ---------------------------------------------------------------------------
-- Resolve requested attachments (case documents) into fixed snapshots.
create or replace function private.resolve_email_attachments(target_case uuid, requested jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ids uuid[];
  out jsonb;
  n int;
  total bigint;
begin
  if requested is null or jsonb_typeof(requested) <> 'array' or jsonb_array_length(requested) = 0 then
    return '[]'::jsonb;
  end if;
  if jsonb_array_length(requested) > 10 then
    raise exception 'Attach at most 10 files' using errcode = '22023';
  end if;
  select array_agg(distinct (case jsonb_typeof(e) when 'string' then e #>> '{}' else e ->> 'document_id' end)::uuid)
    into ids from jsonb_array_elements(requested) e;
  select count(*), coalesce(sum(d.size_bytes), 0),
         coalesce(jsonb_agg(jsonb_build_object(
           'document_id', d.id, 'file_name', coalesce(d.file_name, d.title), 'mime_type', d.mime_type,
           'size_bytes', d.size_bytes, 'storage_bucket', d.storage_bucket, 'storage_path', d.storage_path)
           order by d.created_at), '[]'::jsonb)
    into n, total, out
    from public.documents d
   where d.id = any (ids) and d.case_id = target_case and d.storage_path is not null and d.size_bytes is not null
     and private.can_access_case(d.case_id);
  if n <> coalesce(array_length(ids, 1), 0) then
    raise exception 'Attachments must be uploaded files from this case' using errcode = '22023';
  end if;
  if total > 18 * 1024 * 1024 then
    raise exception 'Attachments are limited to 18 MB in total' using errcode = '22023';
  end if;
  return out;
end;
$$;
revoke all on function private.resolve_email_attachments(uuid, jsonb) from public, anon, authenticated;

create or replace function private.guard_communication_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  conn record;
  appr uuid;
begin
  if not private.is_end_user_request() or private.system_write() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.sent_at := null;
    new.external_message_id := null;
    new.error := null;
    new.approval_id := null;
    new.provider_thread_id := null;
    new.send_attempts := 0;
    new.next_attempt_at := null;
    new.lease_expires_at := null;
    new.sender_connection_id := null;
    new.send_result_unknown := false;
    if (new.direction = 'outbound' and new.status not in ('draft', 'pending_approval'))
       or (new.direction = 'inbound' and new.status <> 'received') then
      raise exception 'New outbound messages start as draft or pending approval' using errcode = '42501';
    end if;
    if new.send_via = 'gmail' then
      new.from_address := null;   -- set from the composer's own Gmail connection below
    end if;
    new.attachments := private.resolve_email_attachments(new.case_id, new.attachments);
  else
    -- Only the composer may change a Gmail message: it will go out from their mailbox.
    if (old.send_via = 'gmail' or new.send_via = 'gmail') and old.created_by is distinct from me then
      raise exception 'Only the person who wrote this email can change it' using errcode = '42501';
    end if;

    new.sent_at := old.sent_at;
    new.external_message_id := old.external_message_id;
    new.error := old.error;
    new.approval_id := old.approval_id;
    new.direction := old.direction;
    new.provider_thread_id := old.provider_thread_id;
    new.send_attempts := old.send_attempts;
    new.next_attempt_at := old.next_attempt_at;
    new.lease_expires_at := old.lease_expires_at;
    new.sender_connection_id := old.sender_connection_id;
    new.send_result_unknown := old.send_result_unknown;
    new.idempotency_key := old.idempotency_key;
    if new.send_via = 'gmail' then
      new.from_address := old.from_address;
    end if;

    if new.status is distinct from old.status then
      if old.status in ('sending', 'sent', 'received', 'cancelled') then
        raise exception 'This message can no longer change status' using errcode = '42501';
      end if;
      if new.status not in ('draft', 'pending_approval', 'cancelled') then
        raise exception 'Status % is set by an approval or by the sending service', new.status using errcode = '42501';
      end if;
    end if;

    if new.subject is distinct from old.subject or new.body is distinct from old.body
       or new.to_address is distinct from old.to_address or new.channel is distinct from old.channel
       or new.client_id is distinct from old.client_id or new.from_address is distinct from old.from_address
       or new.cc_address is distinct from old.cc_address or new.bcc_address is distinct from old.bcc_address
       or new.attachments is distinct from old.attachments or new.send_via is distinct from old.send_via then
      if old.status not in ('draft', 'failed') then
        raise exception 'Message content is locked while pending or approved; move it back to draft first' using errcode = '42501';
      end if;
      if new.attachments is distinct from old.attachments then
        new.attachments := private.resolve_email_attachments(new.case_id, new.attachments);
      end if;
      -- An edited message needs a fresh approval.
      if old.status = 'failed' then
        new.approval_id := null;
        new.send_result_unknown := false;
        if new.status = 'failed' then new.status := 'draft'; end if;
      end if;
    end if;

    -- leaving pending: withdraw the request; leaving approved or failed: the approval no longer applies
    if old.status = 'pending_approval' and new.status <> 'pending_approval' and old.approval_id is not null then
      perform set_config('knight.system_write', 'on', true);
      update public.approvals set status = 'cancelled', decided_by = me, decided_at = now()
       where id = old.approval_id and status = 'pending';
      perform set_config('knight.system_write', 'off', true);
      new.approval_id := null;
    elsif old.status in ('approved', 'failed') and new.status <> old.status then
      new.approval_id := null;
      new.next_attempt_at := null;
      new.send_result_unknown := false;
    end if;
  end if;

  if new.status = 'pending_approval' and (tg_op = 'INSERT' or old.status <> 'pending_approval') then
    if new.send_via = 'gmail' then
      if coalesce(btrim(new.to_address), '') = '' then
        raise exception 'Add at least one recipient' using errcode = '22023';
      end if;
      if coalesce(btrim(new.subject), '') = '' then
        raise exception 'Add a subject' using errcode = '22023';
      end if;
      if not private.has_permission(new.organization_id, 'email.send') then
        raise exception 'You do not have permission to send email' using errcode = '42501';
      end if;
      select c.id, c.email_address into conn
        from public.email_connections c
       where c.organization_id = new.organization_id and c.user_id = me and c.provider = 'gmail' and c.status = 'connected';
      if conn.id is null then
        raise exception 'Connect your Gmail account before requesting approval' using errcode = '22023';
      end if;
      new.from_address := conn.email_address;
      new.sender_connection_id := conn.id;
    end if;

    appr := private.request_approval(
      new.organization_id, new.case_id, 'communication',
      'Send ' || new.channel::text || coalesce(': ' || new.subject, ''),
      'communication', new.id,
      jsonb_build_object('channel', new.channel, 'to', new.to_address, 'cc', new.cc_address, 'bcc', new.bcc_address,
                         'from', new.from_address, 'subject', new.subject, 'body', new.body, 'client_id', new.client_id,
                         'send_via', new.send_via,
                         'attachments', (select coalesce(jsonb_agg(jsonb_build_object(
                                            'document_id', a ->> 'document_id', 'file_name', a ->> 'file_name',
                                            'size_bytes', (a ->> 'size_bytes')::bigint)), '[]'::jsonb)
                                           from jsonb_array_elements(new.attachments) a)));
    new.approval_id := appr;
    if new.send_via = 'gmail' then
      -- External legal communication: an attorney (approvals.decide) must approve it.
      perform set_config('knight.system_write', 'on', true);
      update public.approvals
         set risk_level = 'high',
             summary = 'Email from ' || new.from_address || ' via Gmail to ' || left(new.to_address, 500)
       where id = appr;
      perform set_config('knight.system_write', 'off', true);
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Queue approved Gmail messages and wake the worker
-- ---------------------------------------------------------------------------
create or replace function private.queue_gmail_send()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.send_via = 'gmail' and new.status = 'approved' and old.status is distinct from 'approved' then
    new.next_attempt_at := now();
    new.send_attempts := 0;
    new.lease_expires_at := null;
    new.error := null;
    new.send_result_unknown := false;
  end if;
  return new;
end;
$$;
revoke all on function private.queue_gmail_send() from public, anon, authenticated;
create trigger communications_d_queue_gmail before update on public.communications
  for each row execute function private.queue_gmail_send();

create or replace function private.kick_on_gmail_queued()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.kick_agent_worker();
  return null;
end;
$$;
revoke all on function private.kick_on_gmail_queued() from public, anon, authenticated;
create trigger communications_gmail_queued after update of status on public.communications
  for each row when (new.send_via = 'gmail' and new.status = 'approved' and old.status is distinct from 'approved')
  execute function private.kick_on_gmail_queued();

-- Claim due sends. A send still marked 'sending' after its lease expired may
-- or may not have reached Gmail, so it is failed with send_result_unknown and
-- never retried automatically (no duplicate emails).
create or replace function private.email_claim_sends(max_jobs int)
returns setof public.communications
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.communications c
     set status = 'failed', lease_expires_at = null, next_attempt_at = null, send_result_unknown = true,
         error = 'Gmail did not confirm this send before the time limit. Check your Gmail Sent folder before retrying.'
   where c.send_via = 'gmail' and c.status = 'sending' and c.lease_expires_at < now();

  return query
  update public.communications u
     set status = 'sending', send_attempts = u.send_attempts + 1, lease_expires_at = now() + interval '3 minutes'
   where u.id in (
     select c.id from public.communications c
      where c.send_via = 'gmail' and c.status = 'approved' and c.next_attempt_at <= now()
      order by c.next_attempt_at
      for update skip locked
      limit greatest(1, least(max_jobs, 20)))
  returning u.*;
end;
$$;
revoke all on function private.email_claim_sends(int) from public, anon, authenticated;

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
     or exists (select 1 from public.communications m
                 where m.send_via = 'gmail'
                   and ((m.status = 'approved' and m.next_attempt_at <= now())
                        or (m.status = 'sending' and m.lease_expires_at < now())))
     or exists (select 1 from public.integration_connections c
                 where c.integration_key = 'salesforce' and c.status = 'connected'
                   and (c.last_health_check_at is null or c.last_health_check_at < now() - interval '15 minutes')) then
    perform private.kick_agent_worker();
  end if;
end;
$$;
revoke all on function private.kick_agent_worker_if_due() from public, anon, authenticated;

-- Expired OAuth states are removed by the start function; this keeps the table small regardless.
create or replace function private.purge_gmail_oauth_states()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.gmail_oauth_states where expires_at < now() - interval '1 hour';
$$;
revoke all on function private.purge_gmail_oauth_states() from public, anon, authenticated;
