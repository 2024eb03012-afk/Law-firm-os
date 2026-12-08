# Knight AI Workspace: implementation plan

Date: 2026-12-08. This is Phase 1 of the master brief (inspection and plan). It builds on [PROJECT_AUDIT.md](PROJECT_AUDIT.md), which holds the full codebase audit, and on the Supabase foundation from Task 001. Nothing in this document has been built yet beyond what Task 001 delivered.

## 1. What the inspection found

### Frontend

| Item | Finding |
| --- | --- |
| Framework | React 19 + Vite 8 + TypeScript 7, React Router 7, Tailwind 3. The Vite root is `frontend/`. |
| UI kit | shadcn/ui copies in `frontend/lib/shadcn/` (card, button, select, input, label, dialog, skeleton, textarea, table, sonner …). Shared pieces are in `frontend/components/ui-bits.tsx`, `frontend/components/DataTable.tsx` and `frontend/components/AppLayout.tsx`. `StarterCanvas.tsx` is unused. |
| Routes | There are 14 routes inside `AppLayout`: `/`, `/cases`, `/cases/:caseId`, `/ai-case-intelligence`, `/ai-command-center`, `/documents`, `/research`, `/document-generation`, `/communications`, `/workflows`, `/approvals`, `/analytics`, `/integrations` and `/settings`. Unknown paths fall back to Overview. There are no login or admin routes. |
| Dashboards | Overview (KPIs, docket, activity) and Analytics (Recharts). |
| Forms and interactions | Case create/edit/delete (dialog), AI chat (Command Center), workflow runs, approvals (approve/reject), integration toggles, communications drafts, document "upload" and draft generation. The forms live in the 7 pages that use dialogs or `onSubmit`. |
| Data seam | 13 hook modules in `frontend/hooks/backend/*`, all built on `createBackendHook()`, which calls `POST /api/backend/:group/:fn`. A backend swap can happen here without touching the pages. |
| Mock data | `backend/setup/demoData.ts` is fictional seed data, reloaded into PGlite on every start. In the UI, only option lists are static. |
| Simulated features | Simulated: document content and extraction, research sessions, workflow runs, sending communications, and integrations. AI uses OpenAI through a Retool shim, with canned text when there is no key. |

### Backend today

- Express plus PGlite runs locally only (`server/index.ts`). There are 31 handlers in 13 groups. The hard-coded user is admin.
- Legacy tables (19): users, clients, cases, vehicles, documents, extracted_entities, case_events, tasks, communications, ai_runs, conversations, messages, drafts, workflows, workflow_executions, approvals, activity_logs, integrations, ai_usage.
- The existing AI provider is **OpenAI** (`gpt-4o-mini`). The brief requires Claude, so this shim will be removed.

### Already delivered in Task 001

Supabase client and service layer, `AuthProvider`, and migrations for organizations, departments, profiles, organization_members, super_admins, cases, case_members and activity_logs. Also full RLS with a 79-check attack suite, and the private `legal-documents` bucket. None of it has been applied to a real Supabase project yet.

### Supabase account check (read only)

Your Supabase account has six projects, none of them for Knight AI. Two are active: `Lukev2` and `cowork-hq`. The free plan allows two active projects per organization. So a Knight dev project needs one of three things: a paid plan, pausing one of those projects, or a separate Supabase organization. **This needs your decision before Phase 2 can run against a real database.**

## 2. Key architecture decisions

1. **Supabase does everything server-side.** It provides Postgres, Auth, Storage, Edge Functions (Deno/TypeScript), Queues (`pgmq`), Cron (`pg_cron`), Vault and `pgvector`. There is no separate server to run. Vercel only serves the SPA.
2. **The browser never holds a secret.** The browser talks to Supabase with the publishable key and the user's JWT, and RLS applies. Everything that needs a secret runs in an Edge Function. That covers Claude, Salesforce, NetDocuments, MCP and embeddings.
3. **Edge Functions act as the caller by default.** Each function verifies the JWT and uses a Supabase client built from the caller's token, so RLS still applies. The service role is used only in the background worker and the OAuth callbacks.
   - Those paths check permissions through explicit `can_access_case_as(user, case)` style functions, and the attack suite covers them.
4. **Environments are two Supabase projects: `knight-ai-dev` and `knight-ai-prod`.**
   - Migrations go to dev first and to prod only with your approval.
   - Vercel Preview points to dev and Vercel Production points to prod.
   - Dev uses fictional data only.
5. **Roles combine fixed roles with configurable permissions.** Each membership keeps a built-in role:
   - `owner`, `org_admin`, `attorney`, `paralegal`, `intake_specialist`, `operations_manager` and `it_admin`.
   - Super Admin stays in its own table.

   The `roles` and `permissions` tables map roles to permission keys, such as `cases.create`, `integrations.manage` and `mcp.tools.manage`. Policies call `has_permission(org, key)`.

   Matter content is gated separately by case membership. Example: an IT admin can manage integrations but cannot read case files unless added to the case.
6. **The AI layer sits behind a provider interface.** `AiProvider` defines `chat`, `stream`, `structured` and `countTokens`. The first implementation uses `@anthropic-ai/sdk`. The model comes from the `ANTHROPIC_MODEL` env var, defaulting to `claude-opus-5-5`, and prices come from a `ai_model_pricing` table. Changing models is a config change.
7. **Agents run on our own TypeScript orchestration, as you asked (no LangGraph, no hosted agent service).**
   - The tool loop is a manual Messages-API loop, so every tool call can pass a permission check and, where needed, a human-approval gate.
   - Long jobs run on a queue worker, not in an HTTP request.
8. **Embeddings need a separate provider, because Claude does not produce them.** There are two options:
   - **Option A (recommended to start): Supabase's built-in `gte-small` model inside Edge Functions.** It is 384-dimensional, needs no extra vendor or key, and document text stays inside Supabase.
   - **Option B: Voyage AI.** It is stronger on legal retrieval and Anthropic recommends it, but it is another vendor, key and data processor.

   The schema stores the model name per chunk, so we can switch later with a re-embed job. **This needs your decision before Phase 5.**
9. **NetDocuments stays the system of record for documents.** Supabase Storage keeps working copies and AI drafts only. Approved drafts are saved back to NetDocuments where the integration supports it.

## 3. Database plan (Phase 2)

There are 30 tables in the brief; 8 already exist. The rest arrive in three migration groups. Each group ships with RLS and new attack-suite checks before the next one starts.

| Group | Tables | Notes |
| --- | --- | --- |
| 2a. Access | roles, permissions, role_permissions, plus new enum values for the 7 roles | Roles are seeded. `has_permission()` is added and existing policies are moved onto it. |
| 2b. Matter data | clients, vehicles, documents, document_chunks, case_events, tasks, communications, approvals, notifications | Every row carries `organization_id`, and `case_id` where it relates to a case. Composite FKs stop cross-organization links, as they already do in Task 001. `document_chunks` holds a `vector(384)` column with an HNSW index. |
| 2c. AI and integrations | ai_conversations, ai_messages, ai_runs, ai_usage, agents, agent_executions, workflows, workflow_executions, integrations, integration_connections, mcp_servers, mcp_tools, plus job_queue support and mcp_tool_calls (audit) | OAuth tokens are stored in **Supabase Vault**. Connection rows keep only a Vault secret id, never the token. The UI never reads a secret back. |

Legacy tables without a direct match:

| Legacy table | New home |
| --- | --- |
| `drafts` | `documents` with `kind = 'draft'` |
| research sessions | `ai_conversations` with `purpose = 'research'` |
| `extracted_entities` | `documents.extracted` (jsonb) |
| `conversations` / `messages` | `ai_conversations` / `ai_messages` |

Validation happens in two places:
- In the database: check constraints, enums, lengths and email/URL formats.
- At the API edge: zod schemas in Edge Functions and services.

**Status (2026-12-08):** 2a, 2b and 2c are applied to the dev project. There are 34 public tables, all with RLS, and `supabase/tests/rls-check.mjs` passes 269 of 269 checks. Job queueing lives on `agent_executions` and `workflow_executions` (idempotency key, lease and attempt columns) instead of a separate `job_queue` table. Default API privileges were revoked in `20261208160542_lock_down_default_privileges.sql`, so each table now holds only the grants it needs. Open items carried forward:
- Vector search is tested locally against a stand-in only. It gets a real end-to-end test in Phase 5, once embeddings are written.
- Edge Functions will need a narrow, server-only way to read `private.*_secrets` (Phase 8).

## 4. Recommended order of work

The brief's numbering is kept, but the order changes slightly so that each step runs on real data and the demo backend is retired early:

| Step | Brief phase | Outcome |
| --- | --- | --- |
| 1 | **2. Database** | Groups 2a–2c applied to the dev project, RLS attack suite extended, types generated from the real schema. |
| 2 | **3. Auth and team** | Login, forgot-password and reset-password pages in the existing style. `RequireAuth` applied. Invitation by email (Edge Function `invite-user`). Activate/deactivate users, departments, role assignment, matter access, an admin dashboard and a team activity log. A last-owner guard. |
| 3 | **11a. Core pages on Supabase** | Overview, Cases (with clients and vehicles), Case Detail, tasks, approvals, Settings/Team and Analytics read from Supabase through the existing hooks. Integer ids become UUIDs. PGlite stays only as offline demo mode. |
| 4 | **4. Claude engine** | Edge Function `ai-chat`: streaming (SSE), tools, structured JSON output, conversation history, and token/cost logging to `ai_usage`. Error handling and refusal handling. The OpenAI shim is removed. |
| 5 | **5. AI Brain** | Upload, then extraction (PDF/DOCX text; scanned pages through Claude's PDF and vision input), then chunking, embedding, and `pgvector` search through a `security invoker` SQL function. Retrieval therefore obeys RLS, and answers cite document and chunk. Feedback (thumbs up/down with a note) is stored. |
| 6 | **6. Agents** | Agent registry (config, system prompt, tools, required permission, approval rules). Execution state lives in `agent_executions`. Durable worker: `pgmq` queue, then `pg_cron` calling the `agent-worker` function. Each step is checkpointed and idempotent (unique idempotency key), with retries and backoff, plus lease timeouts so stuck jobs are picked up again. Includes the seven agents in the brief. |
| 7 | **11b. AI pages on Supabase** | AI Command Center, Case Intelligence, Research, Document Generation, Communications and Workflows run on the real engine. |
| 8 | **7. MCP server and client** | See below. |
| 9 | **10. Integration dashboard** | Connect/disconnect, status, errors, tool enable/disable and per-role access. Secrets are write-only. |
| 10 | **8. Salesforce** | Needs credentials (section 6). |
| 11 | **9. NetDocuments** | Needs a decision on ndConnect vs REST, and credentials (section 6). |
| 12 | **12. Hardening** | Backups, monitoring, AI evaluation tests and a production-readiness review. Security work happens in every step; this step closes it out. |

**Step 2 status (2026-12-08):** built and on the dev project. Migrations `20261208170018_phase3_team_admin.sql` (admins see every member's profile; invitees can read only the inviting organization's name; removing a member clears their matter access; triggers write every membership, department and matter-access change to the activity log) and `20261208171539_phase3_merge_org_read_policy.sql`. Edge Function `invite-user` is deployed. Frontend: `/login`, `/forgot-password`, `/reset-password`, `/auth/confirm`, `/welcome` (accept invitations), and **Team & Access** at `/team`, admin only. The workspace routes require a session with an active membership. The Express API also requires a valid Supabase token and an active membership whenever Supabase is configured, so the browser guard is not the only check. RLS suite: 300 of 300 passed. Still waiting on: custom SMTP (pending configuration), the email templates, and a first owner account. Until an owner exists, nobody can sign in to the dev app; the earlier demo pages still read PGlite demo data until step 3.

Every step follows the method you set: inspect, explain, implement, test, fix, document, list the credentials needed, then stop for your approval.

### Phase 7 detail: MCP

**Knight MCP server**
- **Runtime:** an Edge Function (`mcp`) using the official `@modelcontextprotocol/sdk`, with the Streamable HTTP transport.
- **Tools:** the ten listed in the brief. Each one has a zod input schema, a required permission and a rate limit, and every call is written to `mcp_tool_calls`.
- **Data access:** tools run as the calling user through RLS. There is no raw SQL tool.
- **Authentication:** MCP clients authenticate with OAuth 2.1. We use Supabase Auth's OAuth server if the project has it. If not, we issue per-user access tokens that are stored hashed, can be revoked and have scopes.

**MCP client (inside the AI Brain)**
- It connects only to servers on the admin-approved `mcp_servers` list, and only to enabled tools.
- Calls go through our own client, not Claude's hosted MCP connector, so every external tool call passes our permission check and audit log.

### Claude specifics for Phase 4

Recorded now so the plan is accurate:
- The model is `claude-opus-5-5`, read from env, at $4 / $20 per million input/output tokens. Prices are kept in the database so they can be updated without code changes.
- On this model, thinking is always on, and `effort` controls depth. The default effort is `medium`; we set it per use case.
- Forced tool choice is not supported. Structured results use `output_config.format` (JSON schema) or strict tools.
- Responses can end with `stop_reason: "refusal"`. We handle it and plan to enable the server-side model fallback, so a declined request is retried on another model and logged.

## 5. Dependencies to add

| Where | Package | Why |
| --- | --- | --- |
| Edge Functions | `@anthropic-ai/sdk` | Claude API (server only) |
| Edge Functions | `@modelcontextprotocol/sdk` | MCP server and client |
| Edge Functions and frontend | `zod` | Input/output validation |
| Edge Functions | `unpdf`, `mammoth` | PDF and DOCX text extraction |
| Root dev | `supabase` (CLI) | Migrations, local stack, function deploys, type generation |
| Root dev | `@playwright/test` | End-to-end tests of the real app |
| Database extensions | `vector`, `pgmq`, `pg_cron`, `pg_net`, `supabase_vault` | Built into Supabase; enabled by migration |
| Optional, later | Sentry SDK | Error monitoring; needs an account (asked in Phase 12) |

Housekeeping that should happen first:
- `git init`, so every phase can be reviewed and reverted.
- Remove the stale `pnpm-lock.yaml`.
- Upgrade `react-router-dom` to 7.18.7, which fixes a high-severity advisory.

## 6. Credentials and configuration: what is needed, and when

Following your process, each item is requested only when its phase starts. Secrets go into Supabase Edge Function secrets or Vault. They never go in `VITE_` variables, git or logs.

| Needed at | What | Where you get it |
| --- | --- | --- |
| Step 1 (now) | A Supabase dev project. I can create and apply migrations through the connected Supabase account once you approve, or you create it and give me the project ref. | supabase.com dashboard |
| Step 1 | Its Project URL and publishable key, for `frontend/.env.local`. These are browser-safe. | Project Settings → API |
| Step 2 | SMTP for invitation and reset emails (Resend, Postmark, SES …). The built-in sender is rate-limited. | Your email provider |
| Step 4 | `ANTHROPIC_API_KEY`, set as an Edge Function secret. | Claude Console → API keys |
| Step 5 | The embeddings choice (built-in gte-small, or a Voyage API key). | — |
| Step 10 | Salesforce: whether it is production or sandbox, the My Domain URL, an External Client App (consumer key and secret, callback URL from us, scopes `api refresh_token`), and which objects and fields we may read or update. We inspect the org before building against it. | Salesforce Setup → External Client App Manager |
| Step 11 | NetDocuments: whether your firm has ndConnect (MCP). If not, API access through NetDocuments (client ID and secret, repository/cabinet IDs, data-center region). | Your NetDocuments admin or account manager |
| Step 12 | Production Supabase project, Vercel production env vars, and optionally Sentry. | — |

Integrations without credentials will be built with clearly marked "pending configuration" placeholders. They never pretend to be connected.

## 7. Risks and open questions

- **Edge Functions have a per-invocation time limit.** That is why agents, ingestion and sync run on the queue worker in short, checkpointed steps.
- **Document confidentiality.** Content sent to Claude and to any embeddings provider leaves Supabase, so the firm should confirm that this is acceptable under its client-confidentiality obligations. Built-in embeddings reduce the number of processors.
- **Ethical walls and DLP in NetDocuments must be respected.** Whatever NetDocuments denies, we deny too. We never cache content from NetDocuments beyond what the user may see.
- **Human approval is mandatory** for outbound communications, filings, Salesforce writes and saving to NetDocuments. These go through `approvals` and are never automatic.
- **Production readiness will not be claimed** until security, privacy, integration and reliability tests have passed on the real projects.
