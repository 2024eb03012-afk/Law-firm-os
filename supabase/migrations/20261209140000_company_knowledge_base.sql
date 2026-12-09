-- Company Knowledge Base: the firm's own rules, policies, guidelines and
-- reference material, added as files (PDF, DOCX, text), written text or web
-- links. Entries are documents with kind 'knowledge' and no case; they are
-- chunked and embedded by ingest-document, and the AI (chat, agents, MCP)
-- searches them under RLS like any other document.
--
-- 1. Private storage bucket firm-knowledge, path {organization_id}/{file}.
--    Reading needs knowledge.view; uploading and deleting need
--    knowledge.manage. No update policy: a stored file cannot be swapped.
-- 2. documents: sources 'link' and 'manual', and source_url for links.
-- 3. A document's file must be in a known bucket, and firm-knowledge files
--    must belong to the document's organization and have no case. (Before
--    this, a row could name any bucket, and ingestion reads files with the
--    server key.)

-- ---------------------------------------------------------------------------
-- 1. Bucket and policies
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'firm-knowledge',
  'firm-knowledge',
  false,
  26214400, -- 25 MB
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/plain',
    'text/markdown',
    'text/csv',
    'text/html'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- "{org}/{file}" -> org, or null for anything malformed or unknown.
create or replace function private.knowledge_object_org(object_name text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  parts text[] := string_to_array(object_name, '/');
  org_id uuid;
begin
  if array_length(parts, 1) is distinct from 2
     or parts[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or coalesce(parts[2], '') = '' then
    return null;
  end if;
  org_id := parts[1]::uuid;
  if not exists (select 1 from public.organizations o where o.id = org_id) then
    return null;
  end if;
  return org_id;
end;
$$;
revoke all on function private.knowledge_object_org(text) from public, anon;
grant execute on function private.knowledge_object_org(text) to authenticated;

create policy "firm-knowledge: knowledge readers download"
  on storage.objects for select to authenticated
  using (bucket_id = 'firm-knowledge'
         and private.has_permission(private.knowledge_object_org(name), 'knowledge.view'));

create policy "firm-knowledge: knowledge managers upload"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'firm-knowledge'
              and private.has_permission(private.knowledge_object_org(name), 'knowledge.manage'));

create policy "firm-knowledge: knowledge managers delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'firm-knowledge'
         and private.has_permission(private.knowledge_object_org(name), 'knowledge.manage'));

-- ---------------------------------------------------------------------------
-- 2. Sources
-- ---------------------------------------------------------------------------
alter table public.documents drop constraint documents_source_check;
alter table public.documents add constraint documents_source_check
  check (source in ('upload', 'ai', 'netdocuments', 'salesforce', 'email', 'import', 'link', 'manual'));

alter table public.documents
  add column source_url text check (source_url is null or (char_length(source_url) <= 2000 and source_url ~ '^https?://'));

-- ---------------------------------------------------------------------------
-- 3. Where a document's file may live
-- ---------------------------------------------------------------------------
alter table public.documents add constraint documents_known_bucket
  check (storage_bucket is null or storage_bucket in ('legal-documents', 'firm-knowledge'));
alter table public.documents add constraint documents_firm_knowledge_path
  check (storage_bucket is distinct from 'firm-knowledge'
         or (case_id is null and storage_path like organization_id::text || '/%'));

create index documents_org_knowledge_idx on public.documents (organization_id, created_at desc) where case_id is null;
