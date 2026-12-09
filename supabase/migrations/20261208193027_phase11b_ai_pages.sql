-- Phase 11b: AI pages on Supabase.
--
-- 1. Documents get a review status (pending / reviewed / flagged) that people
--    set from Document Intelligence and the matter's Documents tab. Who
--    reviewed and when is stamped by the database and written to the
--    activity log.
-- 2. Agent contracts updated for the live pages: Case Intelligence returns the
--    layout the Case Intelligence page shows; drafting and communication
--    agents can leave a draft for editing (submit_for_approval = false)
--    instead of sending it straight to approval. Existing agents get the new
--    schemas; their instructions are refreshed only if nobody edited them.

-- ---------------------------------------------------------------------------
-- 1. Document review
-- ---------------------------------------------------------------------------
alter table public.documents
  add column review_status text not null default 'pending' check (review_status in ('pending', 'reviewed', 'flagged')),
  add column reviewed_by   uuid references public.profiles (id) on delete set null,
  add column reviewed_at   timestamptz;
create index documents_reviewed_by_idx on public.documents (reviewed_by);

create or replace function private.stamp_document_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if private.is_end_user_request() then
      new.review_status := 'pending';
      new.reviewed_by := null;
      new.reviewed_at := null;
    end if;
    return new;
  end if;
  if new.review_status is distinct from old.review_status then
    new.reviewed_by := (select auth.uid());
    new.reviewed_at := case when new.review_status = 'pending' then null else now() end;
  else
    new.reviewed_by := old.reviewed_by;
    new.reviewed_at := old.reviewed_at;
  end if;
  return new;
end;
$$;
create trigger documents_d_review before insert or update on public.documents
  for each row execute function private.stamp_document_review();

create or replace function private.log_document_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.review_status is distinct from old.review_status then
    perform private.write_team_log(new.organization_id, new.case_id, 'document.' || new.review_status, 'document', new.id,
      jsonb_build_object('title', new.title, 'from', old.review_status));
  end if;
  return null;
end;
$$;
create trigger documents_review_log after update of review_status on public.documents
  for each row execute function private.log_document_review();

revoke all on function private.stamp_document_review(), private.log_document_review() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Agent contracts
-- ---------------------------------------------------------------------------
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
Every key fact, evidence item and timeline entry needs a source. Mark a fact source_backed only when a record states it.
Next steps are operational (collect, request, schedule, review), not legal advice. Mark any step that contacts someone outside the firm or files anything as requiring approval.',
     'medium',
     array['get_case_summary', 'list_case_events', 'list_case_tasks', 'list_case_documents', 'search_documents', 'read_document']::text[],
     'agents.run',
     false,
     '{"type":"object","properties":{"focus":{"type":"string","minLength":1,"maxLength":2000}},"additionalProperties":false}'::jsonb,
     '{"type":"object","properties":{"case_overview":{"type":"string"},"key_facts":{"type":"array","items":{"type":"object","properties":{"fact":{"type":"string"},"source":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""},"source_backed":{"type":"boolean","description":"true only when a record states it; false for an inference or assumption"}},"required":["fact","source","source_backed"],"additionalProperties":false}},"evidence":{"type":"object","properties":{"available":{"type":"array","items":{"type":"object","properties":{"item":{"type":"string"},"source":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}},"required":["item","source"],"additionalProperties":false}},"missing":{"type":"array","items":{"type":"object","properties":{"item":{"type":"string"},"why_it_matters":{"type":"string"}},"required":["item","why_it_matters"],"additionalProperties":false}}},"required":["available","missing"],"additionalProperties":false},"timeline":{"type":"array","items":{"type":"object","properties":{"date":{"type":"string"},"event":{"type":"string"},"source":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}},"required":["date","event","source"],"additionalProperties":false}},"potential_issues":{"type":"array","items":{"type":"object","properties":{"issue":{"type":"string"},"type":{"type":"string","enum":["missing_information","inconsistency","risk","deadline","other"]},"detail":{"type":"string"}},"required":["issue","type","detail"],"additionalProperties":false}},"recommended_next_steps":{"type":"array","items":{"type":"object","properties":{"step":{"type":"string"},"rationale":{"type":"string"},"requires_approval":{"type":"boolean","description":"true when the step is an external communication, filing or other consequential action"}},"required":["step","rationale","requires_approval"],"additionalProperties":false}}},"required":["case_overview","key_facts","evidence","timeline","potential_issues","recommended_next_steps"],"additionalProperties":false}'::jsonb,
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
     '{"type":"object","properties":{"question":{"type":"string","minLength":10,"maxLength":4000},"jurisdiction":{"type":"string","minLength":1,"maxLength":100},"case_type":{"type":"string","minLength":1,"maxLength":100}},"required":["question"],"additionalProperties":false}'::jsonb,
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
Mark every missing fact in the text as [GAP: what is missing] and list it in gaps.
Follow the requested document type, tone and template. End letters with the placeholder signature "[Attorney Name], Knight Law Group".',
     'medium',
     array['get_case_summary', 'list_case_events', 'list_case_tasks', 'list_case_documents', 'search_documents', 'read_document']::text[],
     'agents.run',
     true,
     '{"type":"object","properties":{"document_type":{"type":"string","minLength":1,"maxLength":100},"instructions":{"type":"string","maxLength":8000},"tone":{"type":"string","minLength":1,"maxLength":50},"template":{"type":"string","minLength":1,"maxLength":50},"title":{"type":"string","minLength":1,"maxLength":300},"submit_for_approval":{"type":"boolean"}},"required":["document_type"],"additionalProperties":false}'::jsonb,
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
Mark missing facts in the body as [GAP: what is missing] and list them in gaps.
If the input gives a subject, use it. End with the placeholder signature "[Attorney Name], Knight Law Group".',
     'medium',
     array['get_case_summary', 'list_case_events', 'list_case_tasks', 'search_documents']::text[],
     'agents.run',
     true,
     '{"type":"object","properties":{"purpose":{"type":"string","minLength":10,"maxLength":4000},"tone":{"type":"string","enum":["formal","warm","brief"]},"subject":{"type":"string","minLength":1,"maxLength":300},"submit_for_approval":{"type":"boolean"}},"required":["purpose"],"additionalProperties":false}'::jsonb,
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

update public.agents set input_schema = '{"type":"object","properties":{"intake_notes":{"type":"string","minLength":20,"maxLength":20000},"source":{"type":"string","enum":["phone","web_form","email","walk_in","other"]}},"required":["intake_notes"],"additionalProperties":false}'::jsonb,
       output_schema = '{"type":"object","properties":{"summary":{"type":"string"},"client":{"type":"object","properties":{"name":{"type":["string","null"]},"email":{"type":["string","null"]},"phone":{"type":["string","null"]},"preferred_contact":{"type":["string","null"]}},"required":["name","email","phone","preferred_contact"],"additionalProperties":false},"vehicle":{"type":"object","properties":{"year":{"anyOf":[{"type":"integer"},{"type":"null"}]},"make":{"type":["string","null"]},"model":{"type":["string","null"]},"vin":{"type":["string","null"]},"mileage":{"anyOf":[{"type":"integer"},{"type":"null"}]},"purchase_date":{"type":["string","null"]},"acquisition":{"type":"string","enum":["new","used","lease","unknown"]}},"required":["year","make","model","vin","mileage","purchase_date","acquisition"],"additionalProperties":false},"defects":{"type":"array","items":{"type":"object","properties":{"description":{"type":"string"},"first_reported":{"type":["string","null"]},"repair_attempts":{"anyOf":[{"type":"integer"},{"type":"null"}]},"days_out_of_service":{"anyOf":[{"type":"integer"},{"type":"null"}]}},"required":["description","first_reported","repair_attempts","days_out_of_service"],"additionalProperties":false}},"screening_notes":{"type":"array","items":{"type":"object","properties":{"topic":{"type":"string"},"note":{"type":"string"}},"required":["topic","note"],"additionalProperties":false}},"missing_information":{"type":"array","items":{"type":"string"}},"urgency":{"type":"string","enum":["low","medium","high"]},"recommended_next_steps":{"type":"array","items":{"type":"string"}}},"required":["summary","client","vehicle","defects","screening_notes","missing_information","urgency","recommended_next_steps"],"additionalProperties":false}'::jsonb,
       system_prompt = case when version = 1 then 'You prepare intake summaries for a consumer protection and lemon law firm.
Read the intake notes and fill in every field you can support from them. Use null when the notes do not say.
Screening notes describe facts relevant to an attorney''s eligibility review (repair attempts, days out of service, warranty period, purchase type). Do not decide whether the client has a claim.
List everything an intake specialist should still collect.' else system_prompt end
 where key = 'client_intake';
update public.agents set input_schema = '{"type":"object","properties":{"document_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}},"required":["document_id"],"additionalProperties":false}'::jsonb,
       output_schema = '{"type":"object","properties":{"document_type":{"type":"string"},"summary":{"type":"string"},"key_dates":{"type":"array","items":{"type":"object","properties":{"date":{"type":"string"},"description":{"type":"string"},"page":{"anyOf":[{"type":"integer"},{"type":"null"}]}},"required":["date","description","page"],"additionalProperties":false}},"parties":{"type":"array","items":{"type":"object","properties":{"name":{"type":"string"},"role":{"type":"string"}},"required":["name","role"],"additionalProperties":false}},"vehicle":{"type":"object","properties":{"vin":{"type":["string","null"]},"mileage":{"anyOf":[{"type":"integer"},{"type":"null"}]},"description":{"type":["string","null"]}},"required":["vin","mileage","description"],"additionalProperties":false},"repair_orders":{"type":"array","items":{"type":"object","properties":{"date":{"type":["string","null"]},"mileage":{"anyOf":[{"type":"integer"},{"type":"null"}]},"complaint":{"type":"string"},"diagnosis":{"type":["string","null"]},"repair":{"type":["string","null"]},"days_out_of_service":{"anyOf":[{"type":"integer"},{"type":"null"}]},"page":{"anyOf":[{"type":"integer"},{"type":"null"}]}},"required":["date","mileage","complaint","diagnosis","repair","days_out_of_service","page"],"additionalProperties":false}},"amounts":{"type":"array","items":{"type":"object","properties":{"label":{"type":"string"},"amount":{"type":"number"},"currency":{"type":"string"}},"required":["label","amount","currency"],"additionalProperties":false}},"proposed_timeline_events":{"type":"array","items":{"type":"object","properties":{"event_date":{"type":"string"},"event_type":{"type":"string"},"title":{"type":"string"},"description":{"type":"string"}},"required":["event_date","event_type","title","description"],"additionalProperties":false}},"flags":{"type":"array","items":{"type":"string"}}},"required":["document_type","summary","key_dates","parties","vehicle","repair_orders","amounts","proposed_timeline_events","flags"],"additionalProperties":false}'::jsonb,
       system_prompt = case when version = 1 then 'You extract structured facts from one legal or repair document.
Only record what the document states. Give the page number when the text shows it, otherwise null.
Proposed timeline events are suggestions for a person to review; keep each one tied to a statement in the document.
Use flags for illegible passages, contradictions or anything that needs a person to check.' else system_prompt end
 where key = 'document_processing';
update public.agents set input_schema = '{"type":"object","properties":{"focus":{"type":"string","minLength":1,"maxLength":2000}},"additionalProperties":false}'::jsonb,
       output_schema = '{"type":"object","properties":{"case_overview":{"type":"string"},"key_facts":{"type":"array","items":{"type":"object","properties":{"fact":{"type":"string"},"source":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""},"source_backed":{"type":"boolean","description":"true only when a record states it; false for an inference or assumption"}},"required":["fact","source","source_backed"],"additionalProperties":false}},"evidence":{"type":"object","properties":{"available":{"type":"array","items":{"type":"object","properties":{"item":{"type":"string"},"source":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}},"required":["item","source"],"additionalProperties":false}},"missing":{"type":"array","items":{"type":"object","properties":{"item":{"type":"string"},"why_it_matters":{"type":"string"}},"required":["item","why_it_matters"],"additionalProperties":false}}},"required":["available","missing"],"additionalProperties":false},"timeline":{"type":"array","items":{"type":"object","properties":{"date":{"type":"string"},"event":{"type":"string"},"source":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}},"required":["date","event","source"],"additionalProperties":false}},"potential_issues":{"type":"array","items":{"type":"object","properties":{"issue":{"type":"string"},"type":{"type":"string","enum":["missing_information","inconsistency","risk","deadline","other"]},"detail":{"type":"string"}},"required":["issue","type","detail"],"additionalProperties":false}},"recommended_next_steps":{"type":"array","items":{"type":"object","properties":{"step":{"type":"string"},"rationale":{"type":"string"},"requires_approval":{"type":"boolean","description":"true when the step is an external communication, filing or other consequential action"}},"required":["step","rationale","requires_approval"],"additionalProperties":false}}},"required":["case_overview","key_facts","evidence","timeline","potential_issues","recommended_next_steps"],"additionalProperties":false}'::jsonb,
       system_prompt = case when version = 1 then 'You analyse one matter for the attorney responsible for it.
Start with the case summary, then the timeline, tasks and documents. Search and read documents for the facts you report.
Every key fact, evidence item and timeline entry needs a source. Mark a fact source_backed only when a record states it.
Next steps are operational (collect, request, schedule, review), not legal advice. Mark any step that contacts someone outside the firm or files anything as requiring approval.' else system_prompt end
 where key = 'case_intelligence';
update public.agents set input_schema = '{"type":"object","properties":{"question":{"type":"string","minLength":10,"maxLength":4000},"jurisdiction":{"type":"string","minLength":1,"maxLength":100},"case_type":{"type":"string","minLength":1,"maxLength":100}},"required":["question"],"additionalProperties":false}'::jsonb,
       output_schema = '{"type":"object","properties":{"question":{"type":"string"},"summary":{"type":"string"},"findings":{"type":"array","items":{"type":"object","properties":{"point":{"type":"string"},"sources":{"type":"array","items":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}},"confidence":{"type":"string","enum":["low","medium","high"]}},"required":["point","sources","confidence"],"additionalProperties":false}},"authorities_to_verify":{"type":"array","items":{"type":"object","properties":{"topic":{"type":"string"},"why_relevant":{"type":"string"}},"required":["topic","why_relevant"],"additionalProperties":false}},"open_questions":{"type":"array","items":{"type":"string"}}},"required":["question","summary","findings","authorities_to_verify","open_questions"],"additionalProperties":false}'::jsonb,
       system_prompt = case when version = 1 then 'You prepare research notes for an attorney.
Search the firm''s knowledge documents and, when the run is tied to a matter, that matter''s documents.
Findings must cite the document they come from. If the documents do not answer the question, say so.
Never state a statute, regulation, case name or citation as fact unless it appears in a retrieved document. Topics that need outside legal research go under authorities_to_verify.' else system_prompt end
 where key = 'legal_research';
update public.agents set input_schema = '{"type":"object","properties":{"document_type":{"type":"string","minLength":1,"maxLength":100},"instructions":{"type":"string","maxLength":8000},"tone":{"type":"string","minLength":1,"maxLength":50},"template":{"type":"string","minLength":1,"maxLength":50},"title":{"type":"string","minLength":1,"maxLength":300},"submit_for_approval":{"type":"boolean"}},"required":["document_type"],"additionalProperties":false}'::jsonb,
       output_schema = '{"type":"object","properties":{"title":{"type":"string"},"content":{"type":"string","description":"The full draft in Markdown"},"gaps":{"type":"array","items":{"type":"string"}},"sources":{"type":"array","items":{"type":"string","description":"Where this comes from: a tool result, document title with page, or \"intake notes\""}}},"required":["title","content","gaps","sources"],"additionalProperties":false}'::jsonb,
       system_prompt = case when version = 1 then 'You draft documents for attorney review.
Gather the facts you need with the tools first. Use only facts from the matter''s records.
Begin the content with the line "AI-GENERATED DRAFT — REQUIRES ATTORNEY REVIEW BEFORE ANY USE".
Mark every missing fact in the text as [GAP: what is missing] and list it in gaps.
Follow the requested document type, tone and template. End letters with the placeholder signature "[Attorney Name], Knight Law Group".' else system_prompt end
 where key = 'document_drafting';
update public.agents set input_schema = '{"type":"object","properties":{"purpose":{"type":"string","minLength":10,"maxLength":4000},"tone":{"type":"string","enum":["formal","warm","brief"]},"subject":{"type":"string","minLength":1,"maxLength":300},"submit_for_approval":{"type":"boolean"}},"required":["purpose"],"additionalProperties":false}'::jsonb,
       output_schema = '{"type":"object","properties":{"subject":{"type":"string"},"body":{"type":"string","description":"Plain-text email body"},"gaps":{"type":"array","items":{"type":"string"}},"internal_notes":{"type":"string"}},"required":["subject","body","gaps","internal_notes"],"additionalProperties":false}'::jsonb,
       system_prompt = case when version = 1 then 'You draft emails from the firm to its client about their matter.
Write in plain language a non-lawyer understands. Do not promise outcomes, amounts or dates the records do not support.
Do not include privileged internal analysis. Put anything the reviewer should know in internal_notes.
Mark missing facts in the body as [GAP: what is missing] and list them in gaps.
If the input gives a subject, use it. End with the placeholder signature "[Attorney Name], Knight Law Group".' else system_prompt end
 where key = 'client_communication';
update public.agents set input_schema = '{"type":"object","properties":{"review_type":{"type":"string","enum":["general","deadlines","evidence","readiness"]}},"additionalProperties":false}'::jsonb,
       output_schema = '{"type":"object","properties":{"status_assessment":{"type":"string"},"issues":{"type":"array","items":{"type":"object","properties":{"severity":{"type":"string","enum":["low","medium","high"]},"issue":{"type":"string"},"evidence":{"type":"string"},"recommendation":{"type":"string"}},"required":["severity","issue","evidence","recommendation"],"additionalProperties":false}},"deadlines_to_verify":{"type":"array","items":{"type":"object","properties":{"description":{"type":"string"},"basis":{"type":"string"},"date_if_known":{"type":["string","null"]}},"required":["description","basis","date_if_known"],"additionalProperties":false}},"recommended_tasks":{"type":"array","items":{"type":"object","properties":{"title":{"type":"string"},"priority":{"type":"string","enum":["low","medium","high"]},"due_in_days":{"anyOf":[{"type":"integer"},{"type":"null"}]},"rationale":{"type":"string"}},"required":["title","priority","due_in_days","rationale"],"additionalProperties":false}},"data_quality":{"type":"array","items":{"type":"string"}}},"required":["status_assessment","issues","deadlines_to_verify","recommended_tasks","data_quality"],"additionalProperties":false}'::jsonb,
       system_prompt = case when version = 1 then 'You review one matter the way a senior paralegal would before an attorney meeting.
Check the records for missing documents, inconsistent facts, stalled tasks and dates that need verifying.
Deadlines are listed for a person to verify; never compute a legal deadline as settled.
Recommended tasks must be concrete and tied to an issue you found.' else system_prompt end
 where key = 'case_review';

revoke all on function private.install_default_agents(uuid) from public, anon, authenticated;
