-- Phase 6: agent runtime.
--
-- 1. The seven built-in agents are installed for every organization (and for
--    new ones automatically). Their tools must come from the known catalog.
-- 2. The durable worker queue. The agent_executions row is the job: the worker
--    claims runs with a lease (FOR UPDATE SKIP LOCKED), checkpoints after each
--    model turn, and retries with exponential backoff. A run whose worker
--    dies is picked up again when its lease expires and counts as a failed
--    attempt; after max_attempts it fails for good. One table holds the job
--    and its state, so there is no second queue to keep in step (no pgmq).
-- 3. The worker is woken by pg_net when a run becomes due and by pg_cron
--    every 30 seconds as a safety net. The worker URL and shared secret live
--    in Vault; until both are set the wake-up does nothing (pending configuration).
-- 4. A decision on an agent's approval finishes the run; cancelling a run that
--    waits for approval withdraws its draft.
-- 5. Every run start and outcome is written to the activity log.
--
-- The worker functions live in the private schema with no grants to API roles:
-- only the agent-worker Edge Function, connected directly to Postgres, calls them.

create extension if not exists pg_net with schema extensions;  -- harness:skip
create extension if not exists pg_cron;                         -- harness:skip

-- ---------------------------------------------------------------------------
-- 1. Agent catalog
-- ---------------------------------------------------------------------------
alter table public.agents add constraint agents_tools_known check (
  tools <@ array['get_case_summary', 'list_case_events', 'list_case_tasks', 'list_case_documents',
                 'search_documents', 'read_document']::text[]);

alter table public.agent_executions add constraint agent_executions_input_size
  check (octet_length(input::text) <= 100000);

create or replace function private.install_default_agents(org uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.agents (organization_id, key, name, description, system_prompt, effort, tools,
                             required_permission, requires_approval, input_schema, output_schema, max_steps, enabled)
  values
    (org,
     'client_intake',
     'Client Intake Agent',
     'Turns intake notes from a call, form or email into a structured intake summary with missing information flagged.',
     'You prepare intake summaries for a consumer protection and lemon law firm.
Read the intake notes and fill in every field you can support from them. Use null when the notes do not say.
Screening notes describe facts relevant to an attorney''s eligibility review (repair attempts, days out of service, warranty period, purchase type). Do not decide whether the client has a claim.
List everything an intake specialist should still collect.',
     'low',
     array[]::text[],
     'agents.run',
     false,
     '{"type":"object","properties":{"intake_notes":{"type":"string","minLength":20,"maxLength":20000},"source":{"type":"string","enum":["phone","web_form","email","walk_in","other"]}},"required":["intake_notes"],"additionalProperties":false}'::jsonb,
     '{"type":"object","properties":{"summary":{"type":"string"},"client":{"type":"object","properties":{"name":{"type":["string","null"]},"email":{"type":["string","null"]},"phone":{"type":["string","null"]},"preferred_contact":{"type":["string","null"]}},"required":["name","email","phone","preferred_contact"],"additionalProperties":false},"vehicle":{"type":"object","properties":{"year":{"anyOf":[{"type":"integer"},{"type":"null"}]},"make":{"type":["string","null"]},"model":{"type":["string","null"]},"vin":{"type":["string","null"]},"mileage":{"anyOf":[{"type":"integer"},{"type":"null"}]},"purchase_date":{"type":["string","null"]},"acquisition":{"type":"string","enum":["new","used","lease","unknown"]}},"required":["year","make","model","vin","mileage","purchase_date","acquisition"],"additionalProperties":false},"defects":{"type":"array","items":{"type":"object","properties":{"description":{"type":"string"},"first_reported":{"type":["string","null"]},"repair_attempts":{"anyOf":[{"type":"integer"},{"type":"null"}]},"days_out_of_service":{"anyOf":[{"type":"integer"},{"type":"null"}]}},"required":["description","first_reported","repair_attempts","days_out_of_service"],"additionalProperties":false}},"screening_notes":{"type":"array","items":{"type":"object","properties":{"topic":{"type":"string"},"note":{"type":"string"}},"required":["topic","note"],"additionalProperties":false}},"missing_information":{"type":"array","items":{"type":"string"}},"urgency":{"type":"string","enum":["low","medium","high"]},"recommended_next_steps":{"type":"array","items":{"type":"string"}}},"required":["summary","client","vehicle","defects","screening_notes","missing_information","urgency","recommended_next_steps"],"additionalProperties":false}'::jsonb,
     2,
     true),
    (org,
     'document_processing',
     'Document Processing Agent',
     'Extracts dates, parties, vehicle details, repair orders and amounts from a processed document and proposes timeline events.',
     'You extract structured facts from one legal or repair document.
Only record what the document states. Give the page number when the text shows it, otherwise null.
Proposed timeline events are suggestions for a person to review; keep each one tied to a statement in the document.
Use flags for illegible passages, contradictions or anything that needs a person to check.',
     'low',
     array['read_document']::text[],
     'agents.run',
     false,
     '{"type":"object","properties":{"document_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}},"required":["document_id"],"additionalProperties":false}'::jsonb,
     '{"type":"object","properties":{"document_type":{"type":"string"},"summary":{"type":"string"},"key_dates":{"type":"array","items":{"type":"object","properties":{"date":{"type":"string"},"description":{"type":"string"},"page":{"anyOf":[{"type":"integer"},{"type":"null"}]}},"required":["date","description","page"],"additionalProperties":false}},"parties":{"type":"array","items":{"type":"object","properties":{"name":{"type":"string"},"role":{"type":"string"}},"required":["name","role"],"additionalProperties":false}},"vehicle":{"type":"object","properties":{"vin":{"type":["string","null"]},"mileage":{"anyOf":[{"type":"integer"},{"type":"null"}]},"description":{"type":["string","null"]}},"required":["vin","mileage","description"],"additionalProperties":false},"repair_orders":{"type":"array","items":{"type":"object","properties":{"date":{"type":["string","null"]},"mileage":{"anyOf":[{"type":"integer"},{"type":"null"}]},"complaint":{"type":"string"},"diagnosis":{"type":["string","null"]},"repair":{"type":["string","null"]},"days_out_of_service":{"anyOf":[{"type":"integer"},{"type":"null"}]},"page":{"anyOf":[{"type":"integer"},{"type":"null"}]}},"required":["date","mileage","complaint","diagnosis","repair","days_out_of_service","page"],"additionalProperties":false}},"amounts":{"type":"array","items":{"type":"object","properties":{"label":{"type":"string"},"amount":{"type":"number"},"currency":{"type":"string"}},"required":["label","amount","currency"],"additionalProperties":false}},"proposed_timeline_events":{"type":"array","items":{"type":"object","properties":{"event_date":{"type":"string"},"event_type":{"type":"string"},"title":{"type":"string"},"description":{"type":"string"}},"required":["event_date","event_type","title","description"],"additionalProperties":false}},"flags":{"type":"array","items":{"type":"string"}}},"required":["document_type","summary","key_dates","parties","vehicle","repair_orders","amounts","proposed_timeline_events","flags"],"additionalProperties":false}'::jsonb,
     6,
     true),
    (org,
     'case_intelligence',
     'Case Intelligence Agent',
     'Builds a sourced analysis of a matter: key facts, evidence on file and missing, timeline, risks and next steps.',
     'You analyse one matter for the attorney responsible for it.
Start with the case summary, then the timeline, tasks and documents. Search and read documents for the facts you report.
Every key fact, evidence item and timeline entry needs a source.
Next steps are operational (collect, request, schedule, review), not legal advice.',
     'medium',
     array['get_case_summary', 'list_case_events', 'list_case_tasks', 'list_case_documents', 'search_documents', 'read_document']::text[],
     'agents.run',
     false,
     '{"type":"object","properties":{"focus":{"type":"string","minLength":1,"maxLength":2000}},"additionalProperties":false}'::jsonb,
     '{"type":"object","properties":{"overview":{"type":"string"},"key_facts":{"type":"array","items":{"type":"object","properties":{"fact":{"type":"string"},"source":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}},"required":["fact","source"],"additionalProperties":false}},"evidence_available":{"type":"array","items":{"type":"object","properties":{"item":{"type":"string"},"source":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}},"required":["item","source"],"additionalProperties":false}},"evidence_missing":{"type":"array","items":{"type":"string"}},"timeline":{"type":"array","items":{"type":"object","properties":{"date":{"type":"string"},"event":{"type":"string"},"source":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}},"required":["date","event","source"],"additionalProperties":false}},"risks":{"type":"array","items":{"type":"object","properties":{"risk":{"type":"string"},"severity":{"type":"string","enum":["low","medium","high"]}},"required":["risk","severity"],"additionalProperties":false}},"next_steps":{"type":"array","items":{"type":"object","properties":{"action":{"type":"string"},"priority":{"type":"string","enum":["low","medium","high"]},"owner_role":{"type":"string"}},"required":["action","priority","owner_role"],"additionalProperties":false}},"limitations":{"type":"array","items":{"type":"string"}}},"required":["overview","key_facts","evidence_available","evidence_missing","timeline","risks","next_steps","limitations"],"additionalProperties":false}'::jsonb,
     12,
     true),
    (org,
     'legal_research',
     'Legal Research Agent',
     'Answers a research question from the firm''s knowledge documents and the matter''s records, and lists authorities a lawyer must verify.',
     'You prepare research notes for an attorney.
Search the firm''s knowledge documents and, when the run is tied to a matter, that matter''s documents.
Findings must cite the document they come from. If the documents do not answer the question, say so.
Never state a statute, regulation, case name or citation as fact unless it appears in a retrieved document. Topics that need outside legal research go under authorities_to_verify.',
     'medium',
     array['get_case_summary', 'search_documents', 'read_document']::text[],
     'agents.run',
     false,
     '{"type":"object","properties":{"question":{"type":"string","minLength":10,"maxLength":4000},"jurisdiction":{"type":"string","minLength":1,"maxLength":100}},"required":["question"],"additionalProperties":false}'::jsonb,
     '{"type":"object","properties":{"question":{"type":"string"},"summary":{"type":"string"},"findings":{"type":"array","items":{"type":"object","properties":{"point":{"type":"string"},"sources":{"type":"array","items":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}},"confidence":{"type":"string","enum":["low","medium","high"]}},"required":["point","sources","confidence"],"additionalProperties":false}},"authorities_to_verify":{"type":"array","items":{"type":"object","properties":{"topic":{"type":"string"},"why_relevant":{"type":"string"}},"required":["topic","why_relevant"],"additionalProperties":false}},"open_questions":{"type":"array","items":{"type":"string"}}},"required":["question","summary","findings","authorities_to_verify","open_questions"],"additionalProperties":false}'::jsonb,
     10,
     true),
    (org,
     'document_drafting',
     'Document Drafting Agent',
     'Drafts a letter, summary or memo for a matter. The draft is saved for attorney approval and is never sent or filed.',
     'You draft documents for attorney review.
Gather the facts you need with the tools first. Use only facts from the matter''s records.
Begin the content with the line "AI-GENERATED DRAFT — REQUIRES ATTORNEY REVIEW BEFORE ANY USE".
Mark every missing fact in the text as [GAP: what is missing] and list it in gaps.',
     'medium',
     array['get_case_summary', 'list_case_events', 'list_case_tasks', 'list_case_documents', 'search_documents', 'read_document']::text[],
     'agents.run',
     true,
     '{"type":"object","properties":{"document_type":{"type":"string","enum":["demand_letter","repair_history_summary","client_letter","internal_memo","other"]},"instructions":{"type":"string","minLength":10,"maxLength":8000},"title":{"type":"string","minLength":1,"maxLength":300}},"required":["document_type","instructions"],"additionalProperties":false}'::jsonb,
     '{"type":"object","properties":{"title":{"type":"string"},"content":{"type":"string","description":"The full draft in Markdown"},"gaps":{"type":"array","items":{"type":"string"}},"sources":{"type":"array","items":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}}},"required":["title","content","gaps","sources"],"additionalProperties":false}'::jsonb,
     10,
     true),
    (org,
     'client_communication',
     'Client Communication Agent',
     'Drafts an email to the matter''s client. It goes to the Approval Center and is never sent automatically.',
     'You draft emails from the firm to its client about their matter.
Write in plain language a non-lawyer understands. Do not promise outcomes, amounts or dates the records do not support.
Do not include privileged internal analysis. Put anything the reviewer should know in internal_notes.
Mark missing facts in the body as [GAP: what is missing] and list them in gaps.',
     'medium',
     array['get_case_summary', 'list_case_events', 'list_case_tasks', 'search_documents']::text[],
     'agents.run',
     true,
     '{"type":"object","properties":{"purpose":{"type":"string","minLength":10,"maxLength":4000},"tone":{"type":"string","enum":["formal","warm","brief"]}},"required":["purpose"],"additionalProperties":false}'::jsonb,
     '{"type":"object","properties":{"subject":{"type":"string"},"body":{"type":"string","description":"Plain-text email body"},"gaps":{"type":"array","items":{"type":"string"}},"internal_notes":{"type":"string"}},"required":["subject","body","gaps","internal_notes"],"additionalProperties":false}'::jsonb,
     8,
     true),
    (org,
     'case_review',
     'Case Review Agent',
     'Reviews a matter for gaps, data problems and dates to verify, and recommends tasks.',
     'You review one matter the way a senior paralegal would before an attorney meeting.
Check the records for missing documents, inconsistent facts, stalled tasks and dates that need verifying.
Deadlines are listed for a person to verify; never compute a legal deadline as settled.
Recommended tasks must be concrete and tied to an issue you found.',
     'medium',
     array['get_case_summary', 'list_case_events', 'list_case_tasks', 'list_case_documents', 'search_documents', 'read_document']::text[],
     'agents.run',
     false,
     '{"type":"object","properties":{"review_type":{"type":"string","enum":["general","deadlines","evidence","readiness"]}},"additionalProperties":false}'::jsonb,
     '{"type":"object","properties":{"status_assessment":{"type":"string"},"issues":{"type":"array","items":{"type":"object","properties":{"severity":{"type":"string","enum":["low","medium","high"]},"issue":{"type":"string"},"evidence":{"type":"string"},"recommendation":{"type":"string"}},"required":["severity","issue","evidence","recommendation"],"additionalProperties":false}},"deadlines_to_verify":{"type":"array","items":{"type":"object","properties":{"description":{"type":"string"},"basis":{"type":"string"},"date_if_known":{"type":["string","null"]}},"required":["description","basis","date_if_known"],"additionalProperties":false}},"recommended_tasks":{"type":"array","items":{"type":"object","properties":{"title":{"type":"string"},"priority":{"type":"string","enum":["low","medium","high"]},"due_in_days":{"anyOf":[{"type":"integer"},{"type":"null"}]},"rationale":{"type":"string"}},"required":["title","priority","due_in_days","rationale"],"additionalProperties":false}},"data_quality":{"type":"array","items":{"type":"string"}}},"required":["status_assessment","issues","deadlines_to_verify","recommended_tasks","data_quality"],"additionalProperties":false}'::jsonb,
     12,
     true)
  on conflict (organization_id, key) do nothing;
$$;

revoke all on function private.install_default_agents(uuid) from public, anon, authenticated;

create or replace function private.on_organization_created_agents()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.install_default_agents(new.id);
  return null;
end;
$$;
revoke all on function private.on_organization_created_agents() from public, anon, authenticated;

create trigger organizations_install_agents after insert on public.organizations
  for each row execute function private.on_organization_created_agents();

select private.install_default_agents(o.id) from public.organizations o;

-- ---------------------------------------------------------------------------
-- 2. Execution guard: trusted database routines (approval decisions) may
--    advance a run. Otherwise unchanged from Phase 2c.
-- ---------------------------------------------------------------------------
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
  if not private.is_end_user_request() or private.system_write() then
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

-- ---------------------------------------------------------------------------
-- 3. Worker queue
-- ---------------------------------------------------------------------------
create or replace function private.agent_claim(worker text, lease_seconds int default 300, max_jobs int default 2)
returns setof public.agent_executions
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- a run whose worker died on its last allowed attempt fails for good
  update public.agent_executions
     set status = 'failed', attempt = attempt + 1, lease_owner = null, lease_expires_at = null, finished_at = now(),
         error = 'The worker stopped responding during this run too many times'
   where status = 'running' and lease_expires_at < now() and attempt + 1 >= max_attempts;

  return query
  with picked as (
    select e.id
      from public.agent_executions e
     where (e.status = 'queued' and e.next_attempt_at <= now())
        or (e.status = 'running' and e.lease_expires_at < now())
     order by e.next_attempt_at
     limit greatest(1, least(max_jobs, 10))
     for update skip locked
  )
  update public.agent_executions e
     set attempt          = case when e.status = 'running' then e.attempt + 1 else e.attempt end,
         status           = 'running',
         lease_owner      = worker,
         lease_expires_at = now() + make_interval(secs => greatest(60, least(lease_seconds, 900))),
         started_at       = coalesce(e.started_at, now())
    from picked
   where e.id = picked.id
  returning e.*;
end;
$$;

create or replace function private.agent_checkpoint(run uuid, worker text, new_state jsonb, step int, lease_seconds int default 300)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.agent_executions
     set state = new_state, current_step = step,
         lease_expires_at = now() + make_interval(secs => greatest(60, least(lease_seconds, 900)))
   where id = run and lease_owner = worker and status = 'running';
  return found;
end;
$$;

-- time budget used up: save and hand the run to the next worker pass
create or replace function private.agent_yield(run uuid, worker text, new_state jsonb, step int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.agent_executions
     set state = new_state, current_step = step, status = 'queued',
         lease_owner = null, lease_expires_at = null, next_attempt_at = now()
   where id = run and lease_owner = worker and status = 'running';
  return found;
end;
$$;

-- returns the run's new status, or null if this worker no longer holds it
create or replace function private.agent_fail(run uuid, worker text, message text, retryable boolean)
returns public.execution_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  result public.execution_status;
begin
  update public.agent_executions
     set attempt          = attempt + 1,
         status           = case when retryable and attempt + 1 < max_attempts then 'queued' else 'failed' end::public.execution_status,
         next_attempt_at  = case when retryable and attempt + 1 < max_attempts
                                 then now() + make_interval(secs => least(900, 30 * power(2, attempt)::int))
                                 else next_attempt_at end,
         finished_at      = case when retryable and attempt + 1 < max_attempts then null else now() end,
         error            = left(coalesce(message, 'Unknown error'), 2000),
         lease_owner      = null,
         lease_expires_at = null
   where id = run and lease_owner = worker and status = 'running'
  returning status into result;
  return result;
end;
$$;

create or replace function private.agent_complete(run uuid, worker text, result jsonb, new_state jsonb, approval uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.agent_executions
     set output = result, state = new_state, approval_id = approval, error = null,
         status = case when approval is null then 'succeeded' else 'waiting_approval' end::public.execution_status,
         finished_at = case when approval is null then now() end,
         lease_owner = null, lease_expires_at = null
   where id = run and lease_owner = worker and status = 'running';
  return found;
end;
$$;

revoke all on function
  private.agent_claim(text, int, int),
  private.agent_checkpoint(uuid, text, jsonb, int, int),
  private.agent_yield(uuid, text, jsonb, int),
  private.agent_fail(uuid, text, text, boolean),
  private.agent_complete(uuid, text, jsonb, jsonb, uuid)
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Wake-up: pg_net on new due work, pg_cron every 30 seconds as a safety net
-- ---------------------------------------------------------------------------
create or replace function private.kick_agent_worker()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  worker_url    text;
  worker_secret text;
begin
  select s.decrypted_secret into worker_url    from vault.decrypted_secrets s where s.name = 'agent_worker_url';
  select s.decrypted_secret into worker_secret from vault.decrypted_secrets s where s.name = 'agent_worker_secret';
  if worker_url is null or worker_secret is null then
    return;  -- pending configuration
  end if;
  perform net.http_post(
    url := worker_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-knight-worker-secret', worker_secret),
    timeout_milliseconds := 5000);
end;
$$;

create or replace function private.kick_agent_worker_if_due()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.agent_executions e
              where (e.status = 'queued' and e.next_attempt_at <= now())
                 or (e.status = 'running' and e.lease_expires_at < now())) then
    perform private.kick_agent_worker();
  end if;
end;
$$;

create or replace function private.on_agent_execution_due()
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

create trigger agent_executions_wake after insert or update of status, next_attempt_at on public.agent_executions
  for each row when (new.status = 'queued' and new.next_attempt_at <= now())
  execute function private.on_agent_execution_due();

revoke all on function private.kick_agent_worker(), private.kick_agent_worker_if_due(), private.on_agent_execution_due()
  from public, anon, authenticated;

select cron.schedule('knight-agent-worker', '30 seconds', 'select private.kick_agent_worker_if_due()');  -- harness:skip

-- ---------------------------------------------------------------------------
-- 4. Approvals and cancellation
-- ---------------------------------------------------------------------------
create or replace function private.on_agent_approval_decided()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  prev text := current_setting('knight.system_write', true);
begin
  if new.status = old.status or new.status = 'pending' then
    return null;
  end if;
  perform set_config('knight.system_write', 'on', true);
  update public.agent_executions e
     set status = case when new.status = 'approved' then 'succeeded' else 'cancelled' end::public.execution_status,
         finished_at = now(),
         state = e.state || jsonb_build_object('decision', jsonb_build_object(
                   'status', new.status, 'decided_by', new.decided_by, 'decided_at', new.decided_at, 'note', new.decision_note))
   where e.approval_id = new.id and e.status = 'waiting_approval';
  perform set_config('knight.system_write', coalesce(prev, ''), true);
  return null;
end;
$$;
create trigger approvals_agent_decided after update of status on public.approvals
  for each row execute function private.on_agent_approval_decided();

create or replace function private.on_agent_execution_cancelled()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  prev text := current_setting('knight.system_write', true);
begin
  -- Only a cancellation by a person withdraws the draft. When a decision on the
  -- approval cancelled the run, the approval is no longer pending and the
  -- decision's own trigger sets the draft's status.
  if new.status = 'cancelled' and old.status = 'waiting_approval' and old.approval_id is not null
     and exists (select 1 from public.approvals a where a.id = old.approval_id and a.status = 'pending') then
    perform set_config('knight.system_write', 'on', true);
    update public.approvals
       set status = 'cancelled', decided_by = (select auth.uid()), decided_at = now()
     where id = old.approval_id and status = 'pending';
    update public.communications set status = 'draft', approval_id = null
     where approval_id = old.approval_id and status = 'pending_approval';
    update public.documents set status = 'draft', approval_id = null
     where approval_id = old.approval_id and status = 'pending_approval';
    perform set_config('knight.system_write', coalesce(prev, ''), true);
  end if;
  return null;
end;
$$;
create trigger agent_executions_cancelled after update of status on public.agent_executions
  for each row execute function private.on_agent_execution_cancelled();

-- ---------------------------------------------------------------------------
-- 5. Execution history in the activity log
-- ---------------------------------------------------------------------------
create or replace function private.log_agent_execution()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.write_team_log(new.organization_id, new.case_id, 'agent.run_requested', 'agent_execution', new.id,
      jsonb_build_object('agent_id', new.agent_id, 'agent_version', new.agent_version));
  elsif new.status is distinct from old.status and new.status in ('waiting_approval', 'succeeded', 'failed', 'cancelled') then
    perform private.write_team_log(new.organization_id, new.case_id, 'agent.run_' || new.status::text, 'agent_execution', new.id,
      jsonb_build_object('agent_id', new.agent_id, 'attempt', new.attempt, 'error', new.error, 'approval_id', new.approval_id));
  end if;
  return null;
end;
$$;
create trigger agent_executions_log after insert or update of status on public.agent_executions
  for each row execute function private.log_agent_execution();

revoke all on function
  private.guard_execution_change(),
  private.on_agent_approval_decided(),
  private.on_agent_execution_cancelled(),
  private.log_agent_execution()
from public, anon, authenticated;
