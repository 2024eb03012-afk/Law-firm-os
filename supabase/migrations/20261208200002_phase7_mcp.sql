-- Phase 7: Knight AI MCP server and MCP client.
--
-- 1. mcp_clients: the OAuth clients (from Supabase Auth's OAuth 2.1 server) an
--    administrator has approved for the organization. A token issued to any
--    other client is refused by the mcp Edge Function.
-- 2. mcp_tool_calls.oauth_client_id: which OAuth client made a call, so
--    administrators can see and approve clients that tried to connect.
-- 3. The ten Knight AI tools, installed for every organization (generated from
--    supabase/functions/_shared/mcp/knight-tools.ts). Tools that write start
--    disabled.
-- 4. private.set_mcp_server_secret: stores an external MCP server's token in
--    Supabase Vault. Only the server (mcp-admin Edge Function) can call it.

-- ---------------------------------------------------------------------------
-- 1. Approved OAuth clients
-- ---------------------------------------------------------------------------
create table public.mcp_clients (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  client_id        text not null check (char_length(client_id) between 1 and 200),
  name             text not null check (char_length(name) between 1 and 200),
  enabled          boolean not null default false,
  approved_by      uuid references public.profiles (id) on delete set null,
  approved_at      timestamptz,
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, client_id)
);
create index mcp_clients_approved_by_idx on public.mcp_clients (approved_by);
create index mcp_clients_created_by_idx  on public.mcp_clients (created_by);

-- Who approved a client, and when, is stamped here, never taken from the browser.
create or replace function private.guard_mcp_client_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_end_user_request() then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.client_id is distinct from old.client_id then
    raise exception 'Add a new entry instead of changing the client id' using errcode = '42501';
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
revoke all on function private.guard_mcp_client_change() from public, anon, authenticated;

create trigger mcp_clients_b_stamp    before insert or update on public.mcp_clients for each row execute function private.b_stamp_creator();
create trigger mcp_clients_c_guard    before insert or update on public.mcp_clients for each row execute function private.guard_mcp_client_change();
create trigger mcp_clients_updated_at before update on public.mcp_clients for each row execute function private.set_updated_at();
create trigger mcp_clients_audit      after insert or update or delete on public.mcp_clients for each row execute function private.audit_config_change();

alter table public.mcp_clients enable row level security;
create policy "mcp_clients: users and managers read" on public.mcp_clients for select to authenticated
  using (private.has_permission(organization_id, 'mcp.use') or private.has_permission(organization_id, 'mcp.manage'));
create policy "mcp_clients: managers insert" on public.mcp_clients for insert to authenticated
  with check (private.has_permission(organization_id, 'mcp.manage'));
create policy "mcp_clients: managers update" on public.mcp_clients for update to authenticated
  using (private.has_permission(organization_id, 'mcp.manage'))
  with check (private.has_permission(organization_id, 'mcp.manage'));
create policy "mcp_clients: managers delete" on public.mcp_clients for delete to authenticated
  using (private.has_permission(organization_id, 'mcp.manage'));
revoke all on public.mcp_clients from anon;
grant select, insert, update, delete on public.mcp_clients to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Which OAuth client made a call
-- ---------------------------------------------------------------------------
alter table public.mcp_tool_calls add column oauth_client_id text check (oauth_client_id is null or char_length(oauth_client_id) <= 200);
create index mcp_tool_calls_oauth_client_idx on public.mcp_tool_calls (organization_id, oauth_client_id)
  where oauth_client_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Knight AI tools for every organization
-- ---------------------------------------------------------------------------
create or replace function private.install_knight_mcp_tools(org uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.mcp_tools (organization_id, name, description, input_schema, enabled, required_permission,
                                risk_level, requires_approval, rate_limit_per_minute)
  values
    (org, 'search_cases', 'Find matters you can access by case number, title, client name or vehicle. Returns up to 25 matters with status, priority and lead attorney.', '{"type":"object","properties":{"query":{"description":"Words to look for; omit to list the most recently updated matters","type":"string","maxLength":200},"status":{"type":"string","enum":["intake","active","under_review","demand_sent","settlement_discussions","litigation","closed_won","closed_lost"]},"limit":{"default":10,"type":"integer","minimum":1,"maximum":25}},"additionalProperties":false}'::jsonb, true, null, 'low'::public.risk_level, false, 60),
    (org, 'get_case_details', 'One matter''s summary: client, vehicle, status, description, open tasks and the list of documents (metadata only).', '{"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}},"required":["case_id"],"additionalProperties":false}'::jsonb, true, null, 'low'::public.risk_level, false, 60),
    (org, 'search_documents', 'Semantic search over the text of processed documents you can access, optionally within one matter. Returns excerpts with document id, title and pages.', '{"type":"object","properties":{"query":{"type":"string","minLength":1,"maxLength":1000},"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"match_count":{"default":6,"type":"integer","minimum":1,"maximum":10}},"required":["query"],"additionalProperties":false}'::jsonb, true, null, 'low'::public.risk_level, false, 30),
    (org, 'get_document_metadata', 'A document''s details without its contents: title, matter, category, type, processing and review status, pages, size and dates.', '{"type":"object","properties":{"document_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}},"required":["document_id"],"additionalProperties":false}'::jsonb, true, null, 'low'::public.risk_level, false, 60),
    (org, 'get_case_timeline', 'A matter''s timeline events in date order: purchase, defects, repair attempts, correspondence, filings.', '{"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}},"required":["case_id"],"additionalProperties":false}'::jsonb, true, null, 'low'::public.risk_level, false, 60),
    (org, 'get_pending_approvals', 'Approval requests still waiting for a decision that you can see, optionally for one matter. Decisions are made in Knight AI, not through this tool.', '{"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"limit":{"default":20,"type":"integer","minimum":1,"maximum":50}},"additionalProperties":false}'::jsonb, true, null, 'low'::public.risk_level, false, 60),
    (org, 'create_task', 'Create a follow-up task, on a matter or for the firm. Needs permission to manage tasks.', '{"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"title":{"type":"string","minLength":1,"maxLength":300},"description":{"type":"string","maxLength":4000},"priority":{"default":"medium","type":"string","enum":["low","medium","high"]},"due_date":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"},"assignee_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}},"required":["title"],"additionalProperties":false}'::jsonb, false, 'tasks.manage', 'medium'::public.risk_level, false, 10),
    (org, 'update_task', 'Change a task''s status, title, description, priority or due date. Assignees may change status; other fields need permission to manage the task.', '{"type":"object","properties":{"task_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"status":{"type":"string","enum":["open","in_progress","blocked","done","cancelled"]},"title":{"type":"string","minLength":1,"maxLength":300},"description":{"type":"string","maxLength":4000},"priority":{"type":"string","enum":["low","medium","high"]},"due_date":{"anyOf":[{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"},{"type":"null"}]}},"required":["task_id"],"additionalProperties":false}'::jsonb, false, null, 'medium'::public.risk_level, false, 20),
    (org, 'draft_client_email', 'Save an email to the matter''s client as a draft waiting for attorney approval. It is addressed to the client email on file and is never sent by this tool.', '{"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"subject":{"type":"string","minLength":1,"maxLength":300},"body":{"type":"string","minLength":1,"maxLength":20000}},"required":["case_id","subject","body"],"additionalProperties":false}'::jsonb, false, 'communications.draft', 'high'::public.risk_level, true, 5),
    (org, 'create_document_draft', 'Save a document draft (Markdown) on a matter. It stays an editable draft unless submit_for_approval is true, which sends it to the Approval Center. Nothing is filed.', '{"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"title":{"type":"string","minLength":1,"maxLength":300},"content":{"type":"string","minLength":1,"maxLength":100000},"document_type":{"type":"string","minLength":1,"maxLength":100},"submit_for_approval":{"default":false,"type":"boolean"}},"required":["case_id","title","content"],"additionalProperties":false}'::jsonb, false, 'documents.upload', 'medium'::public.risk_level, false, 5)
  on conflict on constraint mcp_tools_unique do nothing;
$$;

revoke all on function private.install_knight_mcp_tools(uuid) from public, anon, authenticated;

create or replace function private.on_organization_created_mcp_tools()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.install_knight_mcp_tools(new.id);
  return null;
end;
$$;
revoke all on function private.on_organization_created_mcp_tools() from public, anon, authenticated;

create trigger organizations_install_mcp_tools after insert on public.organizations
  for each row execute function private.on_organization_created_mcp_tools();

select private.install_knight_mcp_tools(o.id) from public.organizations o;

-- ---------------------------------------------------------------------------
-- 4. External server tokens in Vault (server only)
-- ---------------------------------------------------------------------------
create or replace function private.set_mcp_server_secret(server uuid, secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing uuid;
begin
  if secret is null or char_length(secret) < 8 then
    raise exception 'A token is required' using errcode = '22023';
  end if;
  select s.vault_secret_id into existing from private.mcp_server_secrets s where s.server_id = server;
  if existing is null then
    insert into private.mcp_server_secrets (server_id, vault_secret_id)
    values (server, vault.create_secret(secret, 'mcp_server_' || server::text, 'Token for an external MCP server'));
  else
    perform vault.update_secret(existing, secret);
    update private.mcp_server_secrets set updated_at = now() where server_id = server;
  end if;
  update public.mcp_servers set credentials_set_at = now(), status = 'pending_configuration', last_error = null, last_error_at = null
   where id = server;
end;
$$;
revoke all on function private.set_mcp_server_secret(uuid, text) from public, anon, authenticated;
