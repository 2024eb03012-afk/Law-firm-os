# LawFirm OS: implementation plan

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

Your Supabase account has six projects, none of them for LawFirm OS. Two are active: `Lukev2` and `cowork-hq`. The free plan allows two active projects per organization. So a Knight dev project needs one of three things: a paid plan, pausing one of those projects, or a separate Supabase organization. **This needs your decision before Phase 2 can run against a real database.**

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
| 10 | **8. Salesforce** | Built on dev 2026-12-09; waiting on the client's Salesforce credentials to connect. See below. |
| 11 | **9. NetDocuments** | Needs a decision on ndConnect vs REST, and credentials (section 6). |
| 12 | **12. Hardening** | Completed 2026-12-09 (code & verification): monitoring `health` Edge Function, AI safety evaluation suite (`evals.test.ts`), logical backup script (`scripts/backup-db.sh`), and automated readiness checker (`scripts/prod-readiness.mjs`, `PRODUCTION_READINESS.md`). Dashboard actions (Vercel deploy, SMTP, leaked-password protection, origin secrets) remain for final go-live. |

**Step 2 status (2026-12-08):** built and on the dev project. Migrations `20261208170018_phase3_team_admin.sql` (admins see every member's profile; invitees can read only the inviting organization's name; removing a member clears their matter access; triggers write every membership, department and matter-access change to the activity log) and `20261208171539_phase3_merge_org_read_policy.sql`. Edge Function `invite-user` is deployed. Frontend: `/login`, `/forgot-password`, `/reset-password`, `/auth/confirm`, `/welcome` (accept invitations), and **Team & Access** at `/team`, admin only. The workspace routes require a session with an active membership. The Express API also requires a valid Supabase token and an active membership whenever Supabase is configured, so the browser guard is not the only check. RLS suite: 300 of 300 passed. Still waiting on: custom SMTP (pending configuration) and the email templates.

**Step 3 / Phase 11a status (2026-12-09):** built and applied on the dev project. Migration `20261208172755_phase11a_core_pages.sql` adds `private.case_number_counters` (`KL-<year>-<0001>` per org/year), the `security_invoker` `public.case_list` view, and triggers for matter audit logging (`activity_logs`) and `cases.updated_at` bumps. Types regenerated in `frontend/types/database.generated.ts` and `frontend/types/database.types.ts`. `frontend/services/workspace.service.ts` and `frontend/hooks/backend/*` wire Overview, Case Management (`cases/*`), Case Detail (`tasks/*`), Approval Center (`approvals/*`), Settings/Team (`settings/listUsers`), and Analytics (`analytics/getAnalytics`) to Supabase via `LIVE_DATA`, with `Id` updated to support UUIDs and PGlite retained for offline demo mode. First organization (`Knight Law Group`) and owner membership bootstrapped on dev (`bbvejkaalbxjjpxbcpoy`). Verified: `tsc` (0 errors), `vite build` (passed), `vitest` (6/6), RLS suite (`328/328`), function tests (`6/6`), and `supabase db advisors --remote` (only expected `accept_invitation` warning + auth leaked-password-protection warning). Still on PGlite demo data until Phases 5–6, 10, and 11b: Documents, Communications, Drafts, Research, AI pages, Workflows, and Integrations. Still pending user setup: custom SMTP, email templates, and enabling leaked-password protection in Supabase Auth.

**Step 4 / Phase 4 status (2026-12-09):** Claude engine built and deployed to dev (`bbvejkaalbxjjpxbcpoy`). Added `AiProvider` interface and `AnthropicAiProvider` (`@anthropic-ai/sdk` v1.18.0, `zod` v4.6.7) in `supabase/functions/_shared/ai/` (`types.ts`, `schema.ts`, `provider.ts`, `anthropic.ts`, `tools.ts`), supporting `chat`, SSE `stream`, `output_config.format` `structured` JSON, `countTokens`, RLS-scoped case tools (`callerClient`), refusal fallback (`ANTHROPIC_FALLBACK_MODEL`), and automatic `ai_runs`/`ai_usage` cost tracking. Deployed Edge Function `ai-chat` (`--no-verify-jwt`, verifies caller JWT itself). `ANTHROPIC_API_KEY` set in Supabase Edge Function secrets and verified against Anthropic's Messages API (`claude-opus-5-5`, `claude-sonnet-5-5`). Removed the external OpenAI API call from `server/index.ts` (offline PGlite demo stub remains only for legacy demo routes until Phase 11b).

**Step 5 / Phase 5 status (2026-12-09):** AI Brain / RAG built and deployed to dev (`bbvejkaalbxjjpxbcpoy`). Added text/DOCX/PDF extraction (`unpdf`, `mammoth`) with Claude PDF/Vision OCR fallback (`supabase/functions/_shared/ai/extract.ts`), page-aware chunking (`chunk.ts`), built-in `gte-small` 384-d embeddings (`embed.ts`), and RLS-scoped retrieval via `public.match_document_chunks` (`rag.ts`). Deployed Edge Function `ingest-document` and updated `ai-chat` with automatic RAG context injection, `search_case_documents` tool, and persisted `citations` on `ai_messages`. Added `frontend/services/document.service.ts` (`uploadAndIngest`, `ingestDocument`) and `aiService.submitFeedback` / `listConversations` / `listMessages` in `frontend/services/ai.service.ts`. Verified: `tsc` (0 errors), `vite build` (passed), `vitest` (6/6), Edge Function unit tests (18/18), RLS suite (328/328), and `401` auth checks on both deployed functions. Next phase awaiting approval: **Step 6 — Phase 6: Agents** (`agent_executions`, `pgmq`, `pg_cron` worker, and the 7 TypeScript agents).

**Step 6 / Phase 6 status (2026-12-09):** agent system built and deployed to dev (`bbvejkaalbxjjpxbcpoy`). Migration `20261208191155_phase6_agents.sql`:
- Installs the seven built-in agents for every organization (Client Intake, Document Processing, Case Intelligence, Legal Research, Document Drafting, Client Communication, Case Review) and limits agent tools to a known catalog.
- Adds the durable queue (`private.agent_claim/checkpoint/yield/fail/complete`).
- Wakes the worker through `pg_net`, with `pg_cron` every 30 seconds as a safety net.
- Finishes a run when its approval is decided, and withdraws the draft when a waiting run is cancelled.
- Writes each run's start and outcome to the activity log.

The queue is the `agent_executions` table itself (lease + `FOR UPDATE SKIP LOCKED`, exponential backoff, expired leases recovered and counted as attempts, max attempts then failed), not `pgmq`. One table holds both the job and its state, so there is no second queue to keep in step.

Code:
- `supabase/functions/_shared/agents/`: registry with zod input/output validation, read-only tools bound to the run's matter, the runner, and the Postgres backend.
- `supabase/functions/agent-worker`: shared-secret header, direct Postgres connection; every agent read and write runs as the requesting user under RLS.
- `frontend/services/agents.service.ts`

Each run freezes its prompt, tools and model at the first step and checkpoints after every Claude turn. Drafts are written in the same transaction that completes the run, so a retry can never create a second draft. Drafted documents and messages always go through approval and are never sent. Built-in ground rules (no invented facts, treat document text as data, nothing is sent or filed) are added in code and cannot be removed by editing an agent.

Verified:
- Unit tests: 15/15 agent, 33/33 across all Edge Function suites.
- RLS suite: 375/375 (queue, lease, backoff, recovery, dead-letter, approval and cancellation flows).
- `tsc` and `vite build` pass; vitest 6/6.
- The worker returns 401 without the secret.
- Advisors show only the two known items.
- End-to-end on dev with a fictional matter (`[FICTIONAL TEST] Rivera v. Example Motors`): Case Intelligence succeeded with sourced facts. Client Communication produced an email draft to the client address on file, now pending approval. 5 Claude calls cost $0.14 in total.

**Step 7 / Phase 11b status (2026-12-09):** the AI pages run on Supabase and the agents when the app is in live mode (Supabase configured). Demo mode is unchanged.

- Migration `20261208193027_phase11b_ai_pages.sql`, pushed to dev:
  - Adds `documents.review_status` (pending, reviewed or flagged) plus `reviewed_by` and `reviewed_at`.
  - The reviewer and the time are stamped by a trigger, never by the browser, and every change is written to the matter's activity log.
  - Brings the installed agents up to the new input and output contracts.
- Agent changes:
  - Drafting and communication runs take `submit_for_approval`. When it is false, the draft is saved as an editable draft with no approval.
  - Case Intelligence now returns the exact shape the pages render.
  - The generic agent-result approval is only opened for record and extraction agents.
- `ai-chat` changes:
  - A conversation stays bound to its matter.
  - History is the latest 20 turns.
  - The document-list tool reads real columns.
- Frontend: `frontend/services/ai-pages.service.ts` sits behind the existing hooks, so page designs are unchanged.
  - **AI Command Center** streams from `ai-chat`, shows the passages it cited, and records thumbs-up and thumbs-down feedback. Saving a response creates a draft on the matter.
  - **Case Intelligence** and the matter's **AI Analysis** tab run the Case Intelligence agent. The latest analysis is reloaded with the matter.
  - **Legal Research** runs the research agent. It shows the summary, findings with confidence, authorities to verify and open questions, labelled "AI research · unverified", because no research database is connected.
  - **Document Generation** drafts with the drafting agent as an editable draft. Saving and submitting go through the database guards: editing a pending draft first moves it back to draft, which withdraws its approval.
  - **Client Communications** drafts with the communication agent, addressed to the client email on file. No email is sent.
  - **Document Intelligence** and the matter's **Documents** tab upload the real file to private storage and index its text. Process re-runs ingestion. Summarize, Extract and Classify run the document agent once and save its summary, dates, parties and amounts, which also appear as the matter's extracted entities. Review status is real.
  - **Agent Workflows** lists the organization's agents with input forms built from each agent's schema. It shows run history with live progress, results and cancel, and links waiting runs to the Approval Center.
- Verified:
  - `tsc` (0 errors), `vite build`, `vitest` (6/6).
  - Function tests 33/33, RLS suite 386/386, and the Deno type-check.
  - Advisors show only the two known items.
- End-to-end on dev, run as the owner against the fictional Rivera matter:
  - A drafting run with `submit_for_approval: false` succeeded and saved a draft with no approval.
  - Submitting that draft opened a document approval; reopening it cancelled the approval and returned the draft to draft.
  - A research run on the matter succeeded with 5 findings and 4 authorities to verify.
- Not yet checked in a browser while signed in. That needs a dev login (see the report).

**Phase 7 (MCP) status (2026-12-09):** the LawFirm OS MCP server, the MCP client for the AI Brain and the admin page are deployed to dev. Built with the official SDK (`@modelcontextprotocol/sdk` 1.32.2).

- **Server:** Edge Function `mcp` (stateless Streamable HTTP).
  - Ten fixed tools: search_cases, get_case_details, search_documents, get_document_metadata, get_case_timeline, get_pending_approvals, create_task, update_task, draft_client_email, create_document_draft.
  - There is no SQL or free-form query tool.
  - The four tools that write start switched off. `draft_client_email` always saves a `pending_approval` draft, and nothing is sent.
- **Authentication:** Supabase Auth's OAuth 2.1 server.
  - Discovery is served as protected-resource metadata at `…/functions/v1/mcp/.well-known/oauth-protected-resource`.
  - Requests without a token get 401 with `WWW-Authenticate`.
  - Every token is checked with Supabase Auth on each request.
  - A token issued to an OAuth client is accepted only if an administrator approved that client for the organization (`mcp_clients`). The first refused attempt is logged so it can be approved.
- **Identity and permissions:**
  - Each call runs as the signed-in user under RLS (`set local role authenticated`).
  - Before it runs, the call is checked for:
    - active membership
    - approved client
    - `mcp.use`
    - tool enabled
    - allowed role
    - the tool's permission
    - the per-user rate limit
  - The organization comes from `?organization=` or the user's only membership.
- **Validation and audit:**
  - Inputs are strict zod schemas: unknown keys are rejected and ids must be UUIDs.
  - Every call, denial and rate-limit hit is written to `mcp_tool_calls`, recording the client, matter and duration. Long text arguments are redacted.
- **MCP client for the AI Brain:** `ai-chat` offers tools from external servers only when all of these hold:
  - an administrator approved the server
  - the server is connected
  - the tool is enabled and does not require approval
  - the user holds `ai.use`
  - the user meets the tool's role and permission rules

  Calls are rate limited and logged with source `ai_brain`. Results are labelled as data, not instructions.
- **External servers:**
  - Addresses must be HTTPS and must not resolve to private or internal addresses.
  - Tokens are stored in Supabase Vault through `mcp-admin` and are never sent to the browser.
  - "Check and load tools" lists a server's tools, which start switched off. A tool whose description or inputs change is switched off again until reviewed.
- **Migration** `20261208200002_phase7_mcp.sql`: `mcp_clients` with RLS, `mcp_tool_calls.oauth_client_id`, the Knight tools installed for every organization (and for new ones by trigger), and `private.set_mcp_server_secret`.
- **Frontend:**
  - `/oauth/consent` is the OAuth consent page.
  - `/mcp` is the MCP page, with tabs for Connect and your connected apps, LawFirm OS tools, Approved apps (plus apps waiting for approval), External servers and History.
  - The Integrations MCP card links to `/mcp`.
- **Verified:**
  - `tsc`, `vite build` and `vitest` (7/7).
  - Function tests 43/43, including 10 new MCP tests.
  - RLS suite 406/406, including 20 new MCP checks.
  - The Deno type-check with the real SDK types.
  - Advisors show only the two known items.
  - On dev: the metadata endpoint works, a request without a token gets 401 with `WWW-Authenticate`, a bad token gets 401, and GET gets 405.
  - The ten tools are installed.
  - As the owner (rolled back): MCP permissions hold, the Rivera matter is visible, and approving a client stamps the approver.
- **Not yet verified:** a full tool call from an external MCP client. It needs the OAuth server turned on in the dashboard and a signed-in dev user (see the report).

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

### Phase 8 status: Salesforce (2026-12-09)

Built and on the dev project. Not yet connected to a real Salesforce org, because that needs the client's credentials.

- **Connection:** OAuth 2.0 web server flow with PKCE (S256) against the client's My Domain or `test.salesforce.com`, through an External Client App. Scopes are `api refresh_token`. The callback is `https://<ref>.supabase.co/functions/v1/salesforce/callback`. There is one connection per organization, stored in `integration_connections`.
- **Secrets:** the consumer key, consumer secret, refresh token and access token are kept as one Vault secret. The browser never sees them. Access tokens are refreshed on a 401 and saved again. If a refresh token is revoked (`invalid_grant`), the connection is marked as an error and has to be reconnected.
- **Inspection first:** after connecting, and whenever an administrator asks, the function reads the org's API version, `describeGlobal` and the describe for Account, Contact and Lead. It records which objects and fields the integration user can actually read and update. Objects that are missing or not permitted are shown as unavailable and are never queried.
- **Reads:** list, search (`parameterizedSearch`) and get, done live and never cached. SOQL is built only from allowlisted object and field names. Requires `crm.view` (attorney, paralegal, intake specialist, operations manager).
- **Writes:** a user with `crm.request_update` proposes a change. That creates a `crm_updates` row plus a high-risk approval. Only after a person approves it does the worker apply it. Before writing, the worker checks that no field changed in Salesforce since the request; if one did, it stops and marks the update as a conflict. Retries use backoff, up to 5 attempts. Administrators choose which fields may be updated.
- **Health and logs:** the worker checks connection health every 15 minutes (`/limits`, including daily API use). Every call is written to `integration_logs` with its operation, status and duration, but never record contents.
- **Pages:** `/integrations/salesforce` has four tabs: Records, Connection, Updates and Activity.
- **Migrations:** `20261209100000_phase8_salesforce.sql`, plus two follow-ups that update the agent seed text for the LawFirm OS name.
- **Tests:** Salesforce unit tests 12/12 (function tests 55/55 in total), RLS suite 435/435, frontend typecheck, build and vitest 7/7.

### Company Knowledge Base status (2026-12-09)

Added at the user's request. It is built and on the dev project.
- **Page:** `/knowledge` (sidebar item "Knowledge Base"). Entries can be added as files (PDF, DOCX, TXT, MD, CSV, up to 25 MB), written text, or web links. Entries can be filtered by category, viewed, edited (text entries), processed again or removed.
- **Storage:** the private Supabase bucket `firm-knowledge`. Reading needs `knowledge.view`; uploading and deleting need `knowledge.manage`. Files cannot be overwritten.
- **AI:** every entry is indexed by `ingest-document`. Agents and MCP already searched firm knowledge. AI chat now also uses it when a conversation is tied to a matter, but never another matter's documents.
- **Hardening:** a document's file must now be in a known bucket, and knowledge files must sit in their own organization's folder. Before this, ingestion could be pointed at any bucket.
- **Migration:** `20261209140000_company_knowledge_base.sql`. **Function:** `knowledge-import-url`.
- **Tests:** link-safety tests 7/7; RLS suite 514/514, including knowledge storage and rows.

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

**Rename (2026-12-09):** the product is now **LawFirm OS — Operating System for Law Firms**. All user-visible text changed: the app, the sign-in and consent pages, the logo monogram (K → L), the MCP server name (`lawfirm-os`), the AI and agent prompts, and the docs. Migration `20261209090000_rename_lawfirm_os.sql` updates the product name in stored tool and permission descriptions. Internal identifiers (file names, CSS classes, `install_knight_mcp_tools`, storage keys) and the fictional firm "Knight Law Group" are unchanged.
