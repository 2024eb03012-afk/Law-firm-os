-- Least-privilege table grants, enforced for real.
--
-- Correction to 20261208145310_data_api_grants.sql: this project DOES have
-- Supabase's standard default privileges (anon and authenticated receive ALL
-- on every new table in public). That earlier migration's GRANTs were no-ops,
-- and authenticated kept INSERT/UPDATE/DELETE (and TRUNCATE, which the Data API
-- never issues) on tables meant to be read-only. RLS still denied those
-- writes, because no policy allows them, but the second lock was missing.
--
-- This migration:
-- 1. Stops future tables and functions in public from being granted to the
--    API roles automatically (the dashboard's "auto-expose" off).
-- 2. Revokes everything from anon and authenticated on existing tables and
--    re-grants exactly what each table's policies are written for.
-- From here on, every migration grants explicitly; the local RLS suite runs
-- without default grants, so a missing grant fails the tests.

alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- core
grant select, insert, update, delete on public.organizations        to authenticated;
grant select, insert, update, delete on public.departments          to authenticated;
grant select, update                 on public.profiles             to authenticated;
grant select                         on public.super_admins         to authenticated;
grant select, insert, update, delete on public.organization_members to authenticated;
grant select, insert, update, delete on public.cases                to authenticated;
grant select, insert, update, delete on public.case_members         to authenticated;
grant select, insert                 on public.activity_logs        to authenticated;

-- access
grant select                         on public.permissions          to authenticated;
grant select                         on public.roles                to authenticated;
grant select, insert, delete         on public.role_permissions     to authenticated;

-- matter data
grant select, insert, update, delete on public.clients              to authenticated;
grant select, insert, update, delete on public.vehicles             to authenticated;
grant select, insert, update         on public.approvals            to authenticated;
grant select, insert, update, delete on public.documents            to authenticated;
grant select                         on public.document_chunks      to authenticated;
grant select, insert, update, delete on public.case_events          to authenticated;
grant select, insert, update, delete on public.tasks                to authenticated;
grant select, insert, update, delete on public.communications       to authenticated;
grant select, update, delete         on public.notifications        to authenticated;

-- AI, agents, integrations, MCP
grant select, insert, update         on public.ai_model_pricing        to authenticated;
grant select, insert, update, delete on public.ai_conversations        to authenticated;
grant select, insert, update         on public.ai_messages             to authenticated;
grant select                         on public.ai_runs                 to authenticated;
grant select                         on public.ai_usage                to authenticated;
grant select, insert, update, delete on public.agents                  to authenticated;
grant select, insert, update         on public.agent_executions        to authenticated;
grant select, insert, update, delete on public.workflows               to authenticated;
grant select, insert, update         on public.workflow_executions     to authenticated;
grant select                         on public.integrations            to authenticated;
grant select, insert, update, delete on public.integration_connections to authenticated;
grant select, insert, update, delete on public.mcp_servers             to authenticated;
grant select, insert, update, delete on public.mcp_tools               to authenticated;
grant select                         on public.mcp_tool_calls          to authenticated;

-- RPC surface: only these two functions are callable by signed-in users.
revoke all on function public.accept_invitation(uuid) from public, anon;
grant execute on function public.accept_invitation(uuid) to authenticated;
revoke all on function public.match_document_chunks(extensions.vector(384), int, uuid, uuid) from public, anon;
grant execute on function public.match_document_chunks(extensions.vector(384), int, uuid, uuid) to authenticated;
