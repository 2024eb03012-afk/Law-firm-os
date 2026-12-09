-- Website Inquiries CRM: incoming consultation leads captured from the firm's
-- website inquiry form or logged manually on the dashboard, with RLS and
-- direct conversion into matters.

create table public.website_inquiries (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  first_name        text not null check (char_length(btrim(first_name)) between 1 and 120),
  last_name         text not null check (char_length(btrim(last_name)) between 1 and 120),
  phone             text check (phone is null or char_length(phone) <= 40),
  email             text check (email is null or char_length(email) <= 320),
  consultation_type text not null check (consultation_type in ('lemon_law_review', 'other_consultation')),
  message           text not null check (char_length(btrim(message)) between 1 and 5000),
  status            text not null default 'new'
                    check (status in ('new', 'contacted', 'qualified', 'converted', 'archived')),
  source            text not null default 'website_form' check (char_length(source) <= 60),
  notes             text check (notes is null or char_length(notes) <= 5000),
  assigned_to       uuid references public.profiles (id) on delete set null,
  converted_case_id uuid references public.cases (id) on delete set null,
  created_by        uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index website_inquiries_org_created_idx on public.website_inquiries (organization_id, created_at desc);
create index website_inquiries_org_status_idx  on public.website_inquiries (organization_id, status);

create trigger website_inquiries_updated_at
  before update on public.website_inquiries
  for each row execute function private.set_updated_at();

create or replace function private.stamp_website_inquiry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.created_by is null then
    new.created_by := (select auth.uid());
  end if;
  return new;
end;
$$;
revoke all on function private.stamp_website_inquiry() from public;

create trigger website_inquiries_stamp
  before insert on public.website_inquiries
  for each row execute function private.stamp_website_inquiry();

alter table public.website_inquiries enable row level security;

create policy "website_inquiries: org members read"
  on public.website_inquiries for select to authenticated
  using (private.is_org_member(organization_id));

create policy "website_inquiries: org members insert"
  on public.website_inquiries for insert to authenticated
  with check (private.is_org_member(organization_id));

create policy "website_inquiries: org members update"
  on public.website_inquiries for update to authenticated
  using (private.is_org_member(organization_id))
  with check (private.is_org_member(organization_id));

create policy "website_inquiries: org members delete"
  on public.website_inquiries for delete to authenticated
  using (private.is_org_member(organization_id));

revoke all on public.website_inquiries from anon, authenticated;
grant select, insert, update, delete on public.website_inquiries to authenticated;
