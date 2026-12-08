-- Explicit Data API grants.
--
-- This project does not expose new tables to the Data API automatically, so
-- `authenticated` starts with no table privileges. Grant exactly what the RLS
-- policies in 20261208000002 are written for; RLS still decides which rows.
-- `anon` gets nothing: every table requires a signed-in user.

grant usage on schema public to authenticated;

grant select, insert, update, delete on public.organizations        to authenticated; -- insert/delete: super admin only (policy)
grant select, insert, update, delete on public.departments          to authenticated; -- writes: org admins (policy)
grant select, update                 on public.profiles             to authenticated; -- rows created by the auth trigger only
grant select                         on public.super_admins         to authenticated; -- own row only (policy); never writable
grant select, insert, update, delete on public.organization_members to authenticated; -- guarded by policies + triggers
grant select, insert, update, delete on public.cases                to authenticated;
grant select, insert, update, delete on public.case_members         to authenticated;
grant select, insert                 on public.activity_logs        to authenticated; -- append-only

-- Belt and braces: nothing for anonymous visitors.
revoke all on all tables in schema public from anon;

-- RPC used by invited users to accept an invitation (already restricted in
-- 20261208000002; repeated so this file documents the full API surface).
revoke all on function public.accept_invitation(uuid) from public, anon;
grant execute on function public.accept_invitation(uuid) to authenticated;
