-- Knight AI Workspace: private storage for legal documents.
--
-- Bucket: legal-documents (private; no public URLs).
-- Object path convention, enforced by the policies below:
--
--   {organization_id}/{case_id}/{file_name}
--
-- Access follows the case: anyone who can read the case can download its
-- files (through the API or a short-lived signed URL created by an
-- authorized user); anyone who can edit the case can upload; only
-- organization admins can delete. Files are never moved or overwritten by
-- end users (no update policy), so a stored document cannot be swapped.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'legal-documents',
  'legal-documents',
  false,
  52428800, -- 50 MB
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'text/csv',
    'image/jpeg',
    'image/png',
    'image/heic',
    'application/zip'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Parse "{org}/{case}/..." safely. Returns null for anything malformed, so a
-- bad path is denied instead of raising a cast error.
create or replace function private.legal_document_case(object_name text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  parts text[] := string_to_array(object_name, '/');
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  org_id uuid;
  case_id uuid;
begin
  if array_length(parts, 1) is distinct from 3
     or parts[1] !~ uuid_re or parts[2] !~ uuid_re
     or coalesce(parts[3], '') = '' then
    return null;
  end if;
  org_id := parts[1]::uuid;
  case_id := parts[2]::uuid;

  -- the organization segment must be the case's real organization
  if not exists (
    select 1 from public.cases c where c.id = case_id and c.organization_id = org_id
  ) then
    return null;
  end if;
  return case_id;
end;
$$;

revoke all on function private.legal_document_case(text) from public;
grant execute on function private.legal_document_case(text) to authenticated;

create or replace function private.legal_document_org(object_name text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.organization_id
  from public.cases c
  where c.id = private.legal_document_case(object_name);
$$;

revoke all on function private.legal_document_org(text) from public;
grant execute on function private.legal_document_org(text) to authenticated;

-- Policies on storage.objects (RLS is already enabled on it by Supabase).
create policy "legal-documents: case readers download"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'legal-documents'
    and private.can_access_case(private.legal_document_case(name))
  );

create policy "legal-documents: case editors upload"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'legal-documents'
    and private.can_edit_case(private.legal_document_case(name))
  );

create policy "legal-documents: org admins delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'legal-documents'
    and (
      private.is_super_admin()
      or private.is_org_admin(private.legal_document_org(name))
    )
  );

-- No update policy: end users cannot overwrite (upsert) or move documents.
