-- Product renamed to LawFirm OS ("Operating System for Law Firms").
-- Only user-visible text changes; table, function and permission keys stay.

-- The LawFirm OS MCP tools (regenerated from supabase/functions/_shared/mcp/knight-tools.ts).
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
    (org, 'get_pending_approvals', 'Approval requests still waiting for a decision that you can see, optionally for one matter. Decisions are made in LawFirm OS, not through this tool.', '{"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"limit":{"default":20,"type":"integer","minimum":1,"maximum":50}},"additionalProperties":false}'::jsonb, true, null, 'low'::public.risk_level, false, 60),
    (org, 'create_task', 'Create a follow-up task, on a matter or for the firm. Needs permission to manage tasks.', '{"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"title":{"type":"string","minLength":1,"maxLength":300},"description":{"type":"string","maxLength":4000},"priority":{"default":"medium","type":"string","enum":["low","medium","high"]},"due_date":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"},"assignee_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}},"required":["title"],"additionalProperties":false}'::jsonb, false, 'tasks.manage', 'medium'::public.risk_level, false, 10),
    (org, 'update_task', 'Change a task''s status, title, description, priority or due date. Assignees may change status; other fields need permission to manage the task.', '{"type":"object","properties":{"task_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"status":{"type":"string","enum":["open","in_progress","blocked","done","cancelled"]},"title":{"type":"string","minLength":1,"maxLength":300},"description":{"type":"string","maxLength":4000},"priority":{"type":"string","enum":["low","medium","high"]},"due_date":{"anyOf":[{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$"},{"type":"null"}]}},"required":["task_id"],"additionalProperties":false}'::jsonb, false, null, 'medium'::public.risk_level, false, 20),
    (org, 'draft_client_email', 'Save an email to the matter''s client as a draft waiting for attorney approval. It is addressed to the client email on file and is never sent by this tool.', '{"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"subject":{"type":"string","minLength":1,"maxLength":300},"body":{"type":"string","minLength":1,"maxLength":20000}},"required":["case_id","subject","body"],"additionalProperties":false}'::jsonb, false, 'communications.draft', 'high'::public.risk_level, true, 5),
    (org, 'create_document_draft', 'Save a document draft (Markdown) on a matter. It stays an editable draft unless submit_for_approval is true, which sends it to the Approval Center. Nothing is filed.', '{"type":"object","properties":{"case_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"title":{"type":"string","minLength":1,"maxLength":300},"content":{"type":"string","minLength":1,"maxLength":100000},"document_type":{"type":"string","minLength":1,"maxLength":100},"submit_for_approval":{"default":false,"type":"boolean"}},"required":["case_id","title","content"],"additionalProperties":false}'::jsonb, false, 'documents.upload', 'medium'::public.risk_level, false, 5)
  on conflict on constraint mcp_tools_unique do nothing;
$$;
revoke all on function private.install_knight_mcp_tools(uuid) from public, anon, authenticated;

-- Installed copies: only the one description that named the product.
update public.mcp_tools
   set description = replace(description, 'made in Knight AI,', 'made in LawFirm OS,')
 where server_id is null and name = 'get_pending_approvals' and description like '%made in Knight AI,%';

update public.permissions
   set description = 'Connect external MCP clients to LawFirm OS'
 where key = 'mcp.use';
