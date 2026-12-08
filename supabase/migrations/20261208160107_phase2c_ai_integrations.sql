-- Phase 2c: AI, agents, workflows, integrations and MCP.
--
-- Tables: ai_model_pricing, ai_conversations, ai_messages, ai_runs, ai_usage,
-- agents, agent_executions, workflows, workflow_executions, integrations,
-- integration_connections, mcp_servers, mcp_tools, mcp_tool_calls.
-- Private (never exposed through the API): integration_connection_secrets,
-- mcp_server_secrets, which hold only Supabase Vault secret ids.
--
-- Rules enforced here:
-- * Conversations are private to their owner and follow matter access: lose
--   the matter, lose the conversation.
-- * Users write only their own "user" messages and feedback. Assistant/tool
--   messages, AI runs, usage, executions' progress and MCP call history are
--   written by the server (service role) only.
-- * Cost is computed in the database from ai_model_pricing, and usage is
--   rolled up per organization, user, day and model.
-- * Agent and workflow runs are requested by users but advanced only by the
--   worker; users can cancel their own. Runs are idempotent per organization.
-- * No secret is ever stored in a column the API can read. Config that looks
--   like a secret is rejected.
-- * Configuration changes (agents, workflows, integrations, MCP) are audited.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.execution_status  as enum ('queued', 'running', 'waiting_approval', 'succeeded', 'failed', 'cancelled');
create type public.connection_status as enum ('pending_configuration', 'connected', 'error', 'disconnected', 'expired');

-- ---------------------------------------------------------------------------
-- Generic audit for configuration tables: records which columns changed,
-- never their values.
-- ---------------------------------------------------------------------------
create or replace function private.audit_config_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb := to_jsonb(coalesce(new, old));
  changed text[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key) into changed
    from jsonb_each(to_jsonb(new)) n
    where n.value is distinct from (to_jsonb(old) -> n.key) and n.key <> 'updated_at';
    if changed is null then
      return null;
    end if;
  end if;
  if exists (select 1 from public.organizations o where o.id = (r ->> 'organization_id')::uuid) then
    insert into public.activity_logs (organization_id, actor_id, action, entity_type, entity_id, details)
    values ((r ->> 'organization_id')::uuid, (select auth.uid()),
            tg_table_name || '.' || lower(tg_op), tg_table_name, (r ->> 'id')::uuid,
            jsonb_build_object('changed', coalesce(to_jsonb(changed), '[]'::jsonb)));
  end if;
  return null;
end;
$$;

-- Reject configuration objects that carry secrets in plain columns.
create or replace function private.config_has_secret(cfg jsonb)
returns boolean
language sql immutable
set search_path = ''
as $$
  select exists (
    select 1 from jsonb_each(coalesce(cfg, '{}'::jsonb)) e
    where e.key ~* '(secret|token|password|passwd|api[_-]?key|private[_-]?key|credential)'
  );
$$;
revoke all on function private.config_has_secret(jsonb) from public;
grant execute on function private.config_has_secret(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Model pricing (USD per million tokens). Kept in the database so prices can
-- change without a deploy. Writable by super admins only.
-- ---------------------------------------------------------------------------
create table public.ai_model_pricing (
  model                 text primary key,
  provider              text not null default 'anthropic',
  input_per_mtok        numeric(12, 4) not null check (input_per_mtok >= 0),
  output_per_mtok       numeric(12, 4) not null check (output_per_mtok >= 0),
  cache_read_per_mtok   numeric(12, 4) not null default 0 check (cache_read_per_mtok >= 0),
  cache_write_per_mtok  numeric(12, 4) not null default 0 check (cache_write_per_mtok >= 0),
  active                boolean not null default true,
  updated_at            timestamptz not null default now()
);
-- Claude Opus 5.5 list price; cache writes are the 5-minute rate (1.25x input).
insert into public.ai_model_pricing (model, input_per_mtok, output_per_mtok, cache_read_per_mtok, cache_write_per_mtok)
values ('claude-opus-5-5', 4.00, 20.00, 0.20, 5.00);
create trigger ai_model_pricing_updated_at before update on public.ai_model_pricing
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Conversations and messages
-- ---------------------------------------------------------------------------
create table public.ai_conversations (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  case_id          uuid,
  title            text check (title is null or char_length(title) <= 300),
  purpose          text not null default 'chat'
                   check (purpose in ('chat', 'research', 'case_analysis', 'drafting', 'intake', 'review')),
  status           text not null default 'active' check (status in ('active', 'archived')),
  model            text,
  last_message_at  timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete cascade
);
create index ai_conversations_user_idx on public.ai_conversations (user_id, updated_at desc);
create index ai_conversations_case_idx on public.ai_conversations (case_id);
create index ai_conversations_org_idx  on public.ai_conversations (organization_id);

create or replace function private.guard_conversation_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if private.is_end_user_request() then
      new.user_id := (select auth.uid());
    end if;
  elsif new.user_id is distinct from old.user_id then
    raise exception 'A conversation cannot change owner' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger ai_conversations_a_scope    before insert or update on public.ai_conversations for each row execute function private.a_scope_to_case();
create trigger ai_conversations_b_guard    before insert or update on public.ai_conversations for each row execute function private.guard_conversation_change();
create trigger ai_conversations_updated_at before update on public.ai_conversations for each row execute function private.set_updated_at();

-- The caller owns the conversation and can still reach its matter.
create or replace function private.can_access_conversation(target uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.ai_conversations c
    where c.id = target
      and c.user_id = (select auth.uid())
      and private.is_org_member(c.organization_id)
      and (c.case_id is null or private.can_access_case(c.case_id))
  );
$$;
revoke all on function private.can_access_conversation(uuid) from public;
grant execute on function private.can_access_conversation(uuid) to authenticated;

create table public.ai_runs (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations (id) on delete cascade,
  user_id              uuid references public.profiles (id) on delete set null,
  conversation_id      uuid,
  agent_execution_id   uuid,
  case_id              uuid,
  purpose              text not null default 'chat',
  provider             text not null default 'anthropic',
  model                text not null,
  status               text not null default 'running'
                       check (status in ('running', 'succeeded', 'failed', 'refused', 'cancelled')),
  input_tokens         int not null default 0 check (input_tokens >= 0),
  output_tokens        int not null default 0 check (output_tokens >= 0),
  cache_read_tokens    int not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens   int not null default 0 check (cache_write_tokens >= 0),
  cost_usd             numeric(12, 6) not null default 0,
  latency_ms           int check (latency_ms is null or latency_ms >= 0),
  stop_reason          text,
  fallback_model       text,
  request_id           text,
  error                text,
  started_at           timestamptz not null default now(),
  finished_at          timestamptz,
  created_at           timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, conversation_id)
    references public.ai_conversations (organization_id, id) on delete set null (conversation_id),
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete set null (case_id)
);
create index ai_runs_org_started_idx  on public.ai_runs (organization_id, started_at desc);
create index ai_runs_user_idx         on public.ai_runs (user_id, started_at desc);
create index ai_runs_conversation_idx on public.ai_runs (conversation_id);
create index ai_runs_case_idx         on public.ai_runs (case_id);
create index ai_runs_execution_idx    on public.ai_runs (agent_execution_id);

create table public.ai_messages (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  conversation_id  uuid not null,
  role             text not null check (role in ('user', 'assistant', 'tool', 'system')),
  content          jsonb not null default '[]'::jsonb,   -- API content blocks
  text_content     text,                                  -- plain text for display/search
  model            text,
  run_id           uuid,
  stop_reason      text,
  citations        jsonb not null default '[]'::jsonb,    -- document/chunk references
  feedback         smallint check (feedback is null or feedback in (-1, 1)),
  feedback_note    text check (feedback_note is null or char_length(feedback_note) <= 2000),
  feedback_at      timestamptz,
  created_at       timestamptz not null default now(),
  foreign key (organization_id, conversation_id)
    references public.ai_conversations (organization_id, id) on delete cascade,
  foreign key (organization_id, run_id) references public.ai_runs (organization_id, id) on delete set null (run_id)
);
create index ai_messages_conversation_idx on public.ai_messages (conversation_id, created_at);
create index ai_messages_run_idx          on public.ai_messages (run_id);
create index ai_messages_org_idx          on public.ai_messages (organization_id);

create or replace function private.guard_message_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    select c.organization_id into new.organization_id
    from public.ai_conversations c where c.id = new.conversation_id;
  end if;
  if not private.is_end_user_request() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- users speak only as themselves; the server records model output
    if new.role <> 'user' then
      raise exception 'Only the AI service can add % messages', new.role using errcode = '42501';
    end if;
    new.model := null; new.run_id := null; new.stop_reason := null;
    new.citations := '[]'::jsonb;
    new.feedback := null; new.feedback_note := null; new.feedback_at := null;
    new.created_at := now();
    return new;
  end if;

  -- updates: feedback on assistant messages only
  if new.conversation_id is distinct from old.conversation_id or new.organization_id is distinct from old.organization_id
     or new.role is distinct from old.role or new.content is distinct from old.content
     or new.text_content is distinct from old.text_content or new.model is distinct from old.model
     or new.run_id is distinct from old.run_id or new.stop_reason is distinct from old.stop_reason
     or new.citations is distinct from old.citations or new.created_at is distinct from old.created_at then
    raise exception 'Messages cannot be edited; only feedback can be given' using errcode = '42501';
  end if;
  if old.role <> 'assistant' and (new.feedback is distinct from old.feedback or new.feedback_note is distinct from old.feedback_note) then
    raise exception 'Feedback applies to assistant messages only' using errcode = '42501';
  end if;
  new.feedback_at := case when new.feedback is null and new.feedback_note is null then null else now() end;
  return new;
end;
$$;
create trigger ai_messages_guard before insert or update on public.ai_messages
  for each row execute function private.guard_message_change();

-- Cost from pricing, and the per-day rollup.
create table public.ai_usage (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations (id) on delete cascade,
  user_id             uuid references public.profiles (id) on delete cascade,
  usage_date          date not null,
  model               text not null,
  requests            int not null default 0,
  input_tokens        bigint not null default 0,
  output_tokens       bigint not null default 0,
  cache_read_tokens   bigint not null default 0,
  cache_write_tokens  bigint not null default 0,
  cost_usd            numeric(14, 6) not null default 0,
  updated_at          timestamptz not null default now(),
  constraint ai_usage_unique unique nulls not distinct (organization_id, user_id, usage_date, model)
);
create index ai_usage_org_date_idx on public.ai_usage (organization_id, usage_date desc);
create index ai_usage_user_idx     on public.ai_usage (user_id, usage_date desc);

create or replace function private.price_ai_run()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.ai_model_pricing;
begin
  select * into p from public.ai_model_pricing m where m.model = new.model;
  if found then
    new.cost_usd := round((new.input_tokens * p.input_per_mtok
                         + new.output_tokens * p.output_per_mtok
                         + new.cache_read_tokens * p.cache_read_per_mtok
                         + new.cache_write_tokens * p.cache_write_per_mtok) / 1000000.0, 6);
  end if;
  return new;
end;
$$;
create trigger ai_runs_price before insert or update on public.ai_runs
  for each row execute function private.price_ai_run();

create or replace function private.rollup_ai_run()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- count each run once, when it first reaches a final state
  if new.status = 'running' or (tg_op = 'UPDATE' and old.status <> 'running') then
    return null;
  end if;
  insert into public.ai_usage as u (organization_id, user_id, usage_date, model, requests, input_tokens,
                                    output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
  values (new.organization_id, new.user_id, (new.started_at at time zone 'UTC')::date, new.model, 1,
          new.input_tokens, new.output_tokens, new.cache_read_tokens, new.cache_write_tokens, new.cost_usd)
  on conflict on constraint ai_usage_unique do update
    set requests           = u.requests + 1,
        input_tokens       = u.input_tokens + excluded.input_tokens,
        output_tokens      = u.output_tokens + excluded.output_tokens,
        cache_read_tokens  = u.cache_read_tokens + excluded.cache_read_tokens,
        cache_write_tokens = u.cache_write_tokens + excluded.cache_write_tokens,
        cost_usd           = u.cost_usd + excluded.cost_usd,
        updated_at         = now();
  return null;
end;
$$;
create trigger ai_runs_rollup after insert or update of status on public.ai_runs
  for each row execute function private.rollup_ai_run();

-- ---------------------------------------------------------------------------
-- Agents and executions
-- ---------------------------------------------------------------------------
create table public.agents (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations (id) on delete cascade,
  key                  text not null check (key ~ '^[a-z][a-z0-9_]{1,63}$'),
  name                 text not null check (char_length(name) between 1 and 200),
  description          text,
  system_prompt        text not null,
  model                text,             -- null = the server default (ANTHROPIC_MODEL)
  effort               text not null default 'high' check (effort in ('low', 'medium', 'high', 'xhigh', 'max')),
  tools                text[] not null default '{}',
  required_permission  text not null default 'agents.run' references public.permissions (key),
  requires_approval    boolean not null default true,
  approval_rules       jsonb not null default '{}'::jsonb,
  input_schema         jsonb,
  output_schema        jsonb,
  max_steps            int not null default 20 check (max_steps between 1 and 200),
  enabled              boolean not null default false,
  version              int not null default 1,
  created_by           uuid references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (organization_id, key),
  unique (organization_id, id)
);

create or replace function private.version_agent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.system_prompt is distinct from old.system_prompt or new.tools is distinct from old.tools
     or new.model is distinct from old.model or new.effort is distinct from old.effort
     or new.input_schema is distinct from old.input_schema or new.output_schema is distinct from old.output_schema
     or new.approval_rules is distinct from old.approval_rules or new.requires_approval is distinct from old.requires_approval then
    new.version := old.version + 1;
  else
    new.version := old.version;
  end if;
  return new;
end;
$$;
create trigger agents_b_stamp    before insert or update on public.agents for each row execute function private.b_stamp_creator();
create trigger agents_c_version  before update on public.agents for each row execute function private.version_agent();
create trigger agents_updated_at before update on public.agents for each row execute function private.set_updated_at();
create trigger agents_audit      after insert or update or delete on public.agents for each row execute function private.audit_config_change();

create table public.workflows (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  name             text not null check (char_length(name) between 1 and 200),
  description      text,
  trigger_type     text not null default 'manual' check (trigger_type in ('manual', 'schedule', 'event')),
  trigger_config   jsonb not null default '{}'::jsonb,
  steps            jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  enabled          boolean not null default false,
  version          int not null default 1,
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, name),
  unique (organization_id, id)
);
create or replace function private.version_workflow()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version := case when new.steps is distinct from old.steps or new.trigger_config is distinct from old.trigger_config
                         or new.trigger_type is distinct from old.trigger_type
                      then old.version + 1 else old.version end;
  return new;
end;
$$;
create trigger workflows_b_stamp    before insert or update on public.workflows for each row execute function private.b_stamp_creator();
create trigger workflows_c_version  before update on public.workflows for each row execute function private.version_workflow();
create trigger workflows_updated_at before update on public.workflows for each row execute function private.set_updated_at();
create trigger workflows_audit      after insert or update or delete on public.workflows for each row execute function private.audit_config_change();

create table public.workflow_executions (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  workflow_id       uuid not null,
  workflow_version  int,
  case_id           uuid,
  requested_by      uuid references public.profiles (id) on delete set null,
  status            public.execution_status not null default 'queued',
  input             jsonb not null default '{}'::jsonb,
  output            jsonb,
  state             jsonb not null default '{}'::jsonb,
  current_step      int not null default 0,
  attempt           int not null default 0,
  max_attempts      int not null default 3 check (max_attempts between 1 and 10),
  idempotency_key   text not null check (char_length(idempotency_key) between 8 and 200),
  error             text,
  lease_owner       text,
  lease_expires_at  timestamptz,
  next_attempt_at   timestamptz not null default now(),
  started_at        timestamptz,
  finished_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organization_id, idempotency_key),
  unique (organization_id, id),
  foreign key (organization_id, workflow_id) references public.workflows (organization_id, id) on delete restrict,
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete cascade
);
create index workflow_executions_queue_idx on public.workflow_executions (next_attempt_at)
  where status in ('queued', 'running');
create index workflow_executions_workflow_idx on public.workflow_executions (workflow_id, created_at desc);
create index workflow_executions_case_idx     on public.workflow_executions (case_id);
create index workflow_executions_user_idx     on public.workflow_executions (requested_by);

create table public.agent_executions (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations (id) on delete cascade,
  agent_id               uuid not null,
  agent_version          int,
  case_id                uuid,
  workflow_execution_id  uuid,
  requested_by           uuid references public.profiles (id) on delete set null,
  status                 public.execution_status not null default 'queued',
  input                  jsonb not null default '{}'::jsonb,
  output                 jsonb,
  state                  jsonb not null default '{}'::jsonb,   -- checkpoint for resuming
  current_step           int not null default 0,
  attempt                int not null default 0,
  max_attempts           int not null default 3 check (max_attempts between 1 and 10),
  idempotency_key        text not null check (char_length(idempotency_key) between 8 and 200),
  error                  text,
  approval_id            uuid,
  lease_owner            text,
  lease_expires_at       timestamptz,
  next_attempt_at        timestamptz not null default now(),
  started_at             timestamptz,
  finished_at            timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organization_id, idempotency_key),
  unique (organization_id, id),
  foreign key (organization_id, agent_id) references public.agents (organization_id, id) on delete restrict,
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete cascade,
  foreign key (organization_id, workflow_execution_id)
    references public.workflow_executions (organization_id, id) on delete set null (workflow_execution_id),
  foreign key (organization_id, approval_id)
    references public.approvals (organization_id, id) on delete set null (approval_id)
);
create index agent_executions_queue_idx on public.agent_executions (next_attempt_at)
  where status in ('queued', 'running');
create index agent_executions_agent_idx    on public.agent_executions (agent_id, created_at desc);
create index agent_executions_case_idx     on public.agent_executions (case_id);
create index agent_executions_user_idx     on public.agent_executions (requested_by);
create index agent_executions_workflow_idx on public.agent_executions (workflow_execution_id);
create index agent_executions_approval_idx on public.agent_executions (approval_id);

alter table public.ai_runs add constraint ai_runs_agent_execution_fk
  foreign key (organization_id, agent_execution_id)
  references public.agent_executions (organization_id, id) on delete set null (agent_execution_id);

-- Users request runs and may cancel their own; everything else is the worker's.
create or replace function private.guard_execution_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.agents;
  w public.workflows;
begin
  if not private.is_end_user_request() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if tg_table_name = 'agent_executions' then
      select * into a from public.agents x where x.id = new.agent_id;
      if a.id is null or not a.enabled then
        raise exception 'This agent is not enabled' using errcode = '42501';
      end if;
      if not private.has_permission(a.organization_id, a.required_permission) then
        raise exception 'You are not allowed to run this agent' using errcode = '42501';
      end if;
      new.agent_version := a.version;
      new.approval_id := null;
    else
      select * into w from public.workflows x where x.id = new.workflow_id;
      if w.id is null or not w.enabled then
        raise exception 'This workflow is not enabled' using errcode = '42501';
      end if;
      new.workflow_version := w.version;
    end if;
    new.requested_by := (select auth.uid());
    new.status := 'queued';
    new.output := null; new.state := '{}'::jsonb; new.error := null;
    new.current_step := 0; new.attempt := 0;
    new.lease_owner := null; new.lease_expires_at := null; new.next_attempt_at := now();
    new.started_at := null; new.finished_at := null;
    return new;
  end if;

  -- updates by users: cancellation only
  if new.status = 'cancelled' and old.status in ('queued', 'running', 'waiting_approval') then
    if to_jsonb(new) - array['status', 'finished_at', 'updated_at'] <> to_jsonb(old) - array['status', 'finished_at', 'updated_at'] then
      raise exception 'Only the status can change when cancelling' using errcode = '42501';
    end if;
    new.finished_at := now();
    return new;
  end if;
  raise exception 'Runs are advanced by the worker; you can only cancel' using errcode = '42501';
end;
$$;
create trigger workflow_executions_a_scope    before insert or update on public.workflow_executions for each row execute function private.a_scope_to_case();
create trigger workflow_executions_c_guard    before insert or update on public.workflow_executions for each row execute function private.guard_execution_change();
create trigger workflow_executions_updated_at before update on public.workflow_executions for each row execute function private.set_updated_at();
create trigger agent_executions_a_scope       before insert or update on public.agent_executions for each row execute function private.a_scope_to_case();
create trigger agent_executions_c_guard       before insert or update on public.agent_executions for each row execute function private.guard_execution_change();
create trigger agent_executions_updated_at    before update on public.agent_executions for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Integrations
-- ---------------------------------------------------------------------------
create table public.integrations (
  key                        text primary key check (key ~ '^[a-z][a-z0-9_]*$'),
  name                       text not null,
  category                   text not null,
  description                text not null,
  auth_type                  text not null check (auth_type in ('oauth2', 'api_key', 'mcp', 'none')),
  supports_user_connections  boolean not null default false,
  docs_url                   text
);
insert into public.integrations (key, name, category, description, auth_type, supports_user_connections, docs_url) values
  ('salesforce',   'Salesforce',   'CRM',                 'Accounts, contacts and leads through the official Salesforce API (OAuth 2.0).', 'oauth2', false,
   'https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/'),
  ('netdocuments', 'NetDocuments', 'Document management', 'Authoritative document repository; per-user OAuth so repository permissions and ethical walls apply.', 'oauth2', true,
   'https://developer.netdocuments.com/');

create table public.integration_connections (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id) on delete cascade,
  integration_key       text not null references public.integrations (key) on delete restrict,
  user_id               uuid references public.profiles (id) on delete cascade,   -- null = organization-wide
  status                public.connection_status not null default 'pending_configuration',
  display_name          text check (display_name is null or char_length(display_name) <= 200),
  config                jsonb not null default '{}'::jsonb,   -- non-secret settings only
  scopes                text[] not null default '{}',
  external_account_id   text,
  credentials_set_at    timestamptz,     -- set by the server when a secret is stored in Vault
  connected_by          uuid references public.profiles (id) on delete set null,
  connected_at          timestamptz,
  last_health_check_at  timestamptz,
  last_error            text,
  last_error_at         timestamptz,
  created_by            uuid references public.profiles (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint integration_connections_unique unique nulls not distinct (organization_id, integration_key, user_id),
  check (not private.config_has_secret(config))
);
create index integration_connections_org_idx  on public.integration_connections (organization_id);
create index integration_connections_user_idx on public.integration_connections (user_id);

-- Server-maintained fields stay out of users' hands.
create or replace function private.guard_connection_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_end_user_request() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'pending_configuration';
    new.credentials_set_at := null; new.connected_by := null; new.connected_at := null;
    new.last_health_check_at := null; new.last_error := null; new.last_error_at := null;
    new.external_account_id := null;
    if new.user_id is not null and not exists (
         select 1 from public.integrations i where i.key = new.integration_key and i.supports_user_connections) then
      raise exception 'This integration only supports organization-wide connections' using errcode = '23514';
    end if;
  else
    if new.integration_key is distinct from old.integration_key or new.user_id is distinct from old.user_id then
      raise exception 'A connection cannot change integration or owner' using errcode = '42501';
    end if;
    if new.status is distinct from old.status and new.status <> 'disconnected' then
      raise exception 'Connection status is set by the server; you can only disconnect' using errcode = '42501';
    end if;
    new.credentials_set_at := old.credentials_set_at; new.connected_by := old.connected_by;
    new.connected_at := old.connected_at; new.last_health_check_at := old.last_health_check_at;
    new.last_error := old.last_error; new.last_error_at := old.last_error_at;
    new.external_account_id := old.external_account_id;
  end if;
  return new;
end;
$$;
create trigger integration_connections_b_stamp    before insert or update on public.integration_connections for each row execute function private.b_stamp_creator();
create trigger integration_connections_c_guard    before insert or update on public.integration_connections for each row execute function private.guard_connection_change();
create trigger integration_connections_updated_at before update on public.integration_connections for each row execute function private.set_updated_at();
create trigger integration_connections_audit      after insert or update or delete on public.integration_connections for each row execute function private.audit_config_change();

-- ---------------------------------------------------------------------------
-- MCP: approved external servers, tools (Knight's own when server_id is
-- null), and the call history used for audit and rate limiting.
-- ---------------------------------------------------------------------------
create table public.mcp_servers (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations (id) on delete cascade,
  name                text not null check (char_length(name) between 1 and 100),
  url                 text not null check (url ~ '^https://[^[:space:]]+$'),
  transport           text not null default 'streamable_http' check (transport in ('streamable_http', 'sse')),
  auth_type           text not null default 'none' check (auth_type in ('none', 'oauth2', 'bearer')),
  status              public.connection_status not null default 'pending_configuration',
  enabled             boolean not null default false,
  approved_by         uuid references public.profiles (id) on delete set null,
  approved_at         timestamptz,
  credentials_set_at  timestamptz,
  last_seen_at        timestamptz,
  last_error          text,
  last_error_at       timestamptz,
  created_by          uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (organization_id, name),
  unique (organization_id, id)
);

create or replace function private.guard_mcp_server_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_end_user_request() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'pending_configuration';
    new.credentials_set_at := null; new.last_seen_at := null; new.last_error := null; new.last_error_at := null;
  else
    if new.status is distinct from old.status and new.status <> 'disconnected' then
      raise exception 'Server status is set by the server; you can only disconnect' using errcode = '42501';
    end if;
    new.credentials_set_at := old.credentials_set_at; new.last_seen_at := old.last_seen_at;
    new.last_error := old.last_error; new.last_error_at := old.last_error_at;
    -- a changed address must be approved again
    if new.url is distinct from old.url or new.auth_type is distinct from old.auth_type then
      new.enabled := false;
    end if;
  end if;
  if new.enabled and (tg_op = 'INSERT' or not old.enabled) then
    new.approved_by := (select auth.uid());
    new.approved_at := now();
  elsif not new.enabled then
    new.approved_by := null;
    new.approved_at := null;
  else
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  end if;
  return new;
end;
$$;
create trigger mcp_servers_b_stamp    before insert or update on public.mcp_servers for each row execute function private.b_stamp_creator();
create trigger mcp_servers_c_guard    before insert or update on public.mcp_servers for each row execute function private.guard_mcp_server_change();
create trigger mcp_servers_updated_at before update on public.mcp_servers for each row execute function private.set_updated_at();
create trigger mcp_servers_audit      after insert or update or delete on public.mcp_servers for each row execute function private.audit_config_change();

create table public.mcp_tools (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations (id) on delete cascade,
  server_id              uuid,           -- null = a Knight AI tool
  name                   text not null check (name ~ '^[A-Za-z0-9_-]{1,64}$'),
  description            text,
  input_schema           jsonb,
  enabled                boolean not null default false,
  required_permission    text references public.permissions (key),
  allowed_roles          public.org_role[],     -- null = any role holding required_permission
  risk_level             public.risk_level not null default 'medium',
  requires_approval      boolean not null default false,
  rate_limit_per_minute  int not null default 30 check (rate_limit_per_minute between 1 and 10000),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organization_id, id),
  constraint mcp_tools_unique unique nulls not distinct (organization_id, server_id, name),
  foreign key (organization_id, server_id) references public.mcp_servers (organization_id, id) on delete cascade
);
create index mcp_tools_server_idx on public.mcp_tools (server_id);
create trigger mcp_tools_updated_at before update on public.mcp_tools for each row execute function private.set_updated_at();
create trigger mcp_tools_audit      after insert or update or delete on public.mcp_tools for each row execute function private.audit_config_change();

create table public.mcp_tool_calls (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  tool_id          uuid,
  server_id        uuid,
  tool_name        text not null,
  user_id          uuid references public.profiles (id) on delete set null,
  source           text not null check (source in ('external_client', 'ai_brain')),
  client_name      text,
  case_id          uuid,
  arguments        jsonb not null default '{}'::jsonb,   -- redacted by the server before storing
  status           text not null check (status in ('succeeded', 'denied', 'failed', 'rate_limited')),
  error            text,
  duration_ms      int check (duration_ms is null or duration_ms >= 0),
  created_at       timestamptz not null default now(),
  foreign key (organization_id, tool_id) references public.mcp_tools (organization_id, id) on delete set null (tool_id),
  foreign key (organization_id, server_id) references public.mcp_servers (organization_id, id) on delete set null (server_id),
  foreign key (organization_id, case_id) references public.cases (organization_id, id) on delete set null (case_id)
);
create index mcp_tool_calls_org_created_idx on public.mcp_tool_calls (organization_id, created_at desc);
create index mcp_tool_calls_rate_idx        on public.mcp_tool_calls (user_id, tool_id, created_at desc);
create index mcp_tool_calls_tool_idx        on public.mcp_tool_calls (tool_id);
create index mcp_tool_calls_server_idx      on public.mcp_tool_calls (server_id);
create index mcp_tool_calls_case_idx        on public.mcp_tool_calls (case_id);

-- ---------------------------------------------------------------------------
-- Secret references: private schema, never reachable through the API. The
-- secrets themselves live in Supabase Vault and are removed with the row.
-- ---------------------------------------------------------------------------
create table private.integration_connection_secrets (
  connection_id    uuid primary key references public.integration_connections (id) on delete cascade,
  vault_secret_id  uuid not null,
  updated_at       timestamptz not null default now()
);
create table private.mcp_server_secrets (
  server_id        uuid primary key references public.mcp_servers (id) on delete cascade,
  vault_secret_id  uuid not null,
  updated_at       timestamptz not null default now()
);
alter table private.integration_connection_secrets enable row level security;
alter table private.mcp_server_secrets enable row level security;
revoke all on private.integration_connection_secrets, private.mcp_server_secrets from public, anon, authenticated;

create or replace function private.delete_vault_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if to_regclass('vault.secrets') is not null then
    execute 'delete from vault.secrets where id = $1' using old.vault_secret_id;
  end if;
  return null;
end;
$$;
create trigger integration_connection_secrets_cleanup after delete on private.integration_connection_secrets
  for each row execute function private.delete_vault_secret();
create trigger mcp_server_secrets_cleanup after delete on private.mcp_server_secrets
  for each row execute function private.delete_vault_secret();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.ai_model_pricing        enable row level security;
alter table public.ai_conversations        enable row level security;
alter table public.ai_messages             enable row level security;
alter table public.ai_runs                 enable row level security;
alter table public.ai_usage                enable row level security;
alter table public.agents                  enable row level security;
alter table public.agent_executions        enable row level security;
alter table public.workflows               enable row level security;
alter table public.workflow_executions     enable row level security;
alter table public.integrations            enable row level security;
alter table public.integration_connections enable row level security;
alter table public.mcp_servers             enable row level security;
alter table public.mcp_tools               enable row level security;
alter table public.mcp_tool_calls          enable row level security;

-- pricing
create policy "ai_model_pricing: signed-in users read" on public.ai_model_pricing for select to authenticated using (true);
create policy "ai_model_pricing: super admin insert" on public.ai_model_pricing for insert to authenticated
  with check (private.is_super_admin());
create policy "ai_model_pricing: super admin update" on public.ai_model_pricing for update to authenticated
  using (private.is_super_admin()) with check (private.is_super_admin());

-- conversations
create policy "ai_conversations: owner" on public.ai_conversations for select to authenticated
  using (user_id = (select auth.uid()) and private.is_org_member(organization_id)
         and (case_id is null or private.can_access_case(case_id)));
create policy "ai_conversations: AI users start" on public.ai_conversations for insert to authenticated
  with check (private.has_permission(organization_id, 'ai.use')
              and (case_id is null or private.can_access_case(case_id)));
create policy "ai_conversations: owner updates" on public.ai_conversations for update to authenticated
  using (private.can_access_conversation(id))
  with check (user_id = (select auth.uid()));
create policy "ai_conversations: owner deletes" on public.ai_conversations for delete to authenticated
  using (private.can_access_conversation(id));

-- messages
create policy "ai_messages: conversation owner reads" on public.ai_messages for select to authenticated
  using (private.can_access_conversation(conversation_id));
create policy "ai_messages: owner writes own turns" on public.ai_messages for insert to authenticated
  with check (private.can_access_conversation(conversation_id)
              and private.has_permission(organization_id, 'ai.use'));
create policy "ai_messages: owner gives feedback" on public.ai_messages for update to authenticated
  using (private.can_access_conversation(conversation_id))
  with check (private.can_access_conversation(conversation_id));

-- runs and usage (server-written)
create policy "ai_runs: own and usage viewers" on public.ai_runs for select to authenticated
  using (user_id = (select auth.uid()) or private.has_permission(organization_id, 'ai_usage.view'));
create policy "ai_usage: own and usage viewers" on public.ai_usage for select to authenticated
  using (user_id = (select auth.uid()) or private.has_permission(organization_id, 'ai_usage.view'));

-- agents and workflows (configuration)
create policy "agents: members read" on public.agents for select to authenticated
  using (private.is_super_admin() or private.is_org_member(organization_id));
create policy "agents: managers insert" on public.agents for insert to authenticated
  with check (private.has_permission(organization_id, 'agents.manage'));
create policy "agents: managers update" on public.agents for update to authenticated
  using (private.has_permission(organization_id, 'agents.manage'))
  with check (private.has_permission(organization_id, 'agents.manage'));
create policy "agents: managers delete" on public.agents for delete to authenticated
  using (private.has_permission(organization_id, 'agents.manage'));

create policy "workflows: members read" on public.workflows for select to authenticated
  using (private.is_super_admin() or private.is_org_member(organization_id));
create policy "workflows: managers insert" on public.workflows for insert to authenticated
  with check (private.has_permission(organization_id, 'workflows.manage'));
create policy "workflows: managers update" on public.workflows for update to authenticated
  using (private.has_permission(organization_id, 'workflows.manage'))
  with check (private.has_permission(organization_id, 'workflows.manage'));
create policy "workflows: managers delete" on public.workflows for delete to authenticated
  using (private.has_permission(organization_id, 'workflows.manage'));

-- executions
create policy "agent_executions: requester, admins, matter readers" on public.agent_executions for select to authenticated
  using (requested_by = (select auth.uid()) or private.is_org_admin(organization_id) or private.is_super_admin()
         or (case_id is not null and private.can_access_case(case_id)));
create policy "agent_executions: runners request" on public.agent_executions for insert to authenticated
  with check (private.has_permission(organization_id, 'agents.run')
              and (case_id is null or private.can_access_case(case_id)));
create policy "agent_executions: requester or admin cancels" on public.agent_executions for update to authenticated
  using (requested_by = (select auth.uid()) or private.is_org_admin(organization_id))
  with check (requested_by = (select auth.uid()) or private.is_org_admin(organization_id));

create policy "workflow_executions: requester, admins, matter readers" on public.workflow_executions for select to authenticated
  using (requested_by = (select auth.uid()) or private.is_org_admin(organization_id) or private.is_super_admin()
         or (case_id is not null and private.can_access_case(case_id)));
create policy "workflow_executions: runners request" on public.workflow_executions for insert to authenticated
  with check (private.has_permission(organization_id, 'workflows.run')
              and (case_id is null or private.can_access_case(case_id)));
create policy "workflow_executions: requester or admin cancels" on public.workflow_executions for update to authenticated
  using (requested_by = (select auth.uid()) or private.is_org_admin(organization_id))
  with check (requested_by = (select auth.uid()) or private.is_org_admin(organization_id));

-- integrations
create policy "integrations: signed-in users read" on public.integrations for select to authenticated using (true);

create policy "integration_connections: org-wide visible to members, personal to owner" on public.integration_connections
  for select to authenticated
  using (
    private.has_permission(organization_id, 'integrations.manage')
    or (user_id is null and private.is_org_member(organization_id))
    or (user_id = (select auth.uid()) and private.is_org_member(organization_id))
  );
create policy "integration_connections: managers or own personal insert" on public.integration_connections
  for insert to authenticated
  with check (
    (user_id is null and private.has_permission(organization_id, 'integrations.manage'))
    or (user_id = (select auth.uid()) and private.is_org_member(organization_id))
  );
create policy "integration_connections: managers or own personal update" on public.integration_connections
  for update to authenticated
  using (
    (user_id is null and private.has_permission(organization_id, 'integrations.manage'))
    or (user_id = (select auth.uid()) and private.is_org_member(organization_id))
  )
  with check (
    (user_id is null and private.has_permission(organization_id, 'integrations.manage'))
    or (user_id = (select auth.uid()) and private.is_org_member(organization_id))
  );
create policy "integration_connections: managers or own personal delete" on public.integration_connections
  for delete to authenticated
  using (
    private.has_permission(organization_id, 'integrations.manage')
    or (user_id = (select auth.uid()) and private.is_org_member(organization_id))
  );

-- MCP
create policy "mcp_servers: members read" on public.mcp_servers for select to authenticated
  using (private.is_super_admin() or private.is_org_member(organization_id));
create policy "mcp_servers: managers insert" on public.mcp_servers for insert to authenticated
  with check (private.has_permission(organization_id, 'mcp.manage'));
create policy "mcp_servers: managers update" on public.mcp_servers for update to authenticated
  using (private.has_permission(organization_id, 'mcp.manage'))
  with check (private.has_permission(organization_id, 'mcp.manage'));
create policy "mcp_servers: managers delete" on public.mcp_servers for delete to authenticated
  using (private.has_permission(organization_id, 'mcp.manage'));

create policy "mcp_tools: members read" on public.mcp_tools for select to authenticated
  using (private.is_super_admin() or private.is_org_member(organization_id));
create policy "mcp_tools: managers insert" on public.mcp_tools for insert to authenticated
  with check (private.has_permission(organization_id, 'mcp.manage'));
create policy "mcp_tools: managers update" on public.mcp_tools for update to authenticated
  using (private.has_permission(organization_id, 'mcp.manage'))
  with check (private.has_permission(organization_id, 'mcp.manage'));
create policy "mcp_tools: managers delete" on public.mcp_tools for delete to authenticated
  using (private.has_permission(organization_id, 'mcp.manage'));

create policy "mcp_tool_calls: own calls and auditors" on public.mcp_tool_calls for select to authenticated
  using (user_id = (select auth.uid())
         or private.has_permission(organization_id, 'audit.view')
         or private.has_permission(organization_id, 'mcp.manage'));

-- ---------------------------------------------------------------------------
-- Grants (this project does not expose tables automatically)
-- ---------------------------------------------------------------------------
revoke all on public.ai_model_pricing, public.ai_conversations, public.ai_messages, public.ai_runs,
              public.ai_usage, public.agents, public.agent_executions, public.workflows,
              public.workflow_executions, public.integrations, public.integration_connections,
              public.mcp_servers, public.mcp_tools, public.mcp_tool_calls from anon;

grant select, insert, update         on public.ai_model_pricing        to authenticated;
grant select, insert, update, delete on public.ai_conversations        to authenticated;
grant select, insert, update         on public.ai_messages             to authenticated;  -- history kept
grant select                         on public.ai_runs                 to authenticated;  -- server writes
grant select                         on public.ai_usage                to authenticated;  -- server writes
grant select, insert, update, delete on public.agents                  to authenticated;
grant select, insert, update         on public.agent_executions        to authenticated;
grant select, insert, update, delete on public.workflows               to authenticated;
grant select, insert, update         on public.workflow_executions     to authenticated;
grant select                         on public.integrations            to authenticated;
grant select, insert, update, delete on public.integration_connections to authenticated;
grant select, insert, update, delete on public.mcp_servers             to authenticated;
grant select, insert, update, delete on public.mcp_tools               to authenticated;
grant select                         on public.mcp_tool_calls          to authenticated;  -- server writes
