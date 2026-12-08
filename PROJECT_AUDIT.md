# Knight AI Workspace — Project Audit

Date: 2026-12-08 · Scope: whole repository, before the Supabase migration.
Audience: the developer(s) carrying the app from local demo to Supabase and Vercel.

## 1. Current architecture

The app was generated for **Retool** and runs locally through a compatibility shim.

```
Browser (React SPA)
   │  POST /api/backend/:group/:fn   (JSON body = params)
   ▼
server/index.ts  — Express 5, one process, 127.0.0.1:5173
   ├── Vite dev middleware (serves frontend/)
   ├── globalThis.retoolDb  → PGlite (embedded Postgres 17, WASM)
   │                          data in .local-pgdata/
   └── globalThis.openai    → OpenAI API if OPENAI_API_KEY is set,
                              otherwise canned demo text
backend/<group>/<fn>.ts — 31 handler functions, raw SQL via retoolDb.query
```

| Area | What is there |
| --- | --- |
| Repo layout | npm workspaces (`frontend`, `backend`); `package-lock.json` is current. A `pnpm-lock.yaml` and `pnpm-workspace.yaml` also exist and are stale. Not a git repository. |
| Frontend | React 19, Vite 8, TypeScript 7, React Router 7, Tailwind 3, shadcn/ui on Radix, lucide icons, Recharts, TanStack Table, Sonner. Vite root is `frontend/` (no `src/` folder). |
| TypeScript | No `tsconfig.json` existed, so type checking had never run. One existing error (`AppLayout.tsx`, untyped hook data). |
| Backend | `backend/` handlers expect two Retool globals, `retoolDb` and `openai`, which `server/index.ts` provides. `backend/package.json` has no dependencies and no type declarations for the globals. |
| Database | PGlite, schema in `backend/setup/ddl.ts` (19 tables, `SERIAL` integer ids, no tenant column), seeded on every start from `backend/setup/demoData.ts`. |
| Auth | None. `server/index.ts` stamps every request as `sarah.knight@knightlaw.demo`; `useCurrentUser` returns the same hard-coded user; logout shows a toast. |
| Root `package.json` | Includes a `retool` block mapping files to Retool resource ids. Harmless locally; leftover. |
| Tests | Vitest configured (frontend jsdom, backend node). No test files existed before this task. |

## 2. Existing modules

14 routes, all inside `AppLayout` (sidebar + top bar):

| Route | Page | Data source | Real or simulated |
| --- | --- | --- | --- |
| `/` | Overview | `overview/getOverview` | Real queries on demo data |
| `/cases`, `/cases/:id` | Case Management, Case Detail (3 tabs) | `cases/*`, `tasks/*`, `documents/*`, `caseEvents/*` | Real CRUD on demo data |
| `/ai-case-intelligence` | AI Case Intelligence | `ai/runCaseAnalysis` | OpenAI if key set, else canned |
| `/ai-command-center` | AI Command Center | `ai/chatAssistant`, `drafts/saveDraft` | OpenAI if key set, else canned |
| `/documents` | Document Intelligence | `documents/*` | **Simulated.** Only name, type and size are stored; file contents are discarded; extraction is fake and labelled as such |
| `/research` | Legal Research | `ai/generateResearch`, `research/listResearch` | Simulated sessions |
| `/document-generation` | Document Generation | `ai/generateDraft`, `drafts/*` | OpenAI if key set, else canned |
| `/communications` | Client Communications | `comms/*` | Drafts only; nothing is sent |
| `/workflows` | Agent Workflows | `workflows/*` | Simulated runs |
| `/approvals` | Approval Center | `approvals/*` | Real state changes on demo data |
| `/analytics` | Analytics | `analytics/getAnalytics` | Real aggregates on demo data |
| `/integrations` | Integrations | `integrations/*` | Demo toggles; a guard prevents faking "connected" |
| `/settings` | Settings | `settings/listUsers` | Read-only user list |

Static data in the UI is limited to option lists (case types, priorities, document categories, tones, templates, prompt suggestions). Everything else is fetched. `components/StarterCanvas.tsx` is unused.

Data access pattern: every page calls hooks from `frontend/hooks/backend/*`, built by `createBackendHook(endpoint)` in `hooks/useBackendHook.ts` (fetch + in-memory cache). This single seam is where a backend swap will happen.

## 3. Current dependencies

Runtime (frontend): react 19.2, react-dom, react-router-dom 7.18.4, @radix-ui/* (22 packages), @tanstack/react-table, recharts, lucide-react, sonner, cmdk, vaul, embla-carousel, react-resizable-panels, input-otp, class-variance-authority, clsx, tailwind-merge, es-toolkit, lz4js. Added in this task: **@supabase/supabase-js 2.120.0**.

Dev/root: vite 8, @vitejs/plugin-react, typescript 7, tailwindcss 3, vitest 4, jsdom, express 5, tsx, @electric-sql/pglite 0.6.

Several Radix packages, `cmdk`, `vaul`, `embla-carousel-react`, `input-otp`, `react-resizable-panels` and `lz4js` appear unused by current pages; worth pruning later (the JS bundle is 1.2 MB minified, 346 kB gzipped).

`npm audit`: 4 findings, none from Supabase. **react-router-dom 7.18.4 (high)**: fixed in 7.18.7, a patch upgrade. **vitest 4.1.9 (moderate, dev only)**: fixed in 4.1.12.

## 4. Missing backend functionality

- **Authentication and sessions**: no login, no users, no session; identity is hard-coded server-side.
- **Authorization**: `backend/shared/rbac.ts` looks up the hard-coded email; an unknown email gets `admin`. There is no tenant (organization) concept at all and no per-case access.
- **Multi-tenancy**: no `organization_id` anywhere; integer ids are guessable.
- **File storage**: uploads are not stored.
- **Deployable API**: the API exists only inside the local Express process. A Vercel static deploy serves the SPA but every `/api/backend/*` call returns 404 (verified with a production build).
- **Real AI provider**: OpenAI via a Retool shim; the plan calls for Claude via server-side functions.
- **Email sending, OCR/extraction, workflow execution, integrations**: all simulated.
- **Audit trail**: `activity_logs` exists but is not tamper-proof (any handler can update it, actor is a free-text name).

## 5. Recommended migration plan

Phase 1 (this task, done): Supabase client, typed service layer, AuthProvider, core multi-tenant schema with RLS, private `legal-documents` bucket. The demo keeps running unchanged when Supabase is not configured.

Phase 2, auth UI: login, forgot-password and reset-password pages styled like the existing app; apply `RequireAuth` to the `AppLayout` route; organization switcher in the sidebar if users belong to several organizations.

Phase 3, move data module by module, behind the existing hook seam. For each module: add tables with `organization_id` + `case_id` and RLS (same helper functions), then change the hook in `frontend/hooks/backend/<module>.ts` to call a service function instead of `/api/backend/...`. Order: cases (client, vehicle) → tasks and case events → documents (with Storage) → approvals → communications and drafts → workflows → analytics (SQL views with `security_invoker = true`).

Phase 4, server-side logic in Edge Functions: anything needing secrets or multi-step writes (AI calls with Claude, invitations by email via `auth.admin.inviteUserByEmail`, document processing). Functions verify the caller's JWT and use the caller's client so RLS still applies; the service role is used only where a step truly needs it.

Phase 5, cut over: remove `server/index.ts`, PGlite and the Retool shims; deploy the SPA to Vercel with an SPA rewrite (`/(.*) → /index.html`).

## 6. Potential breaking changes

- **Ids change from integers to UUIDs.** Routes like `/cases/:caseId`, `Number(caseId)` parsing in pages and handlers, and `api-types.ts` all assume numbers.
- **Data shape**: new `cases` has `client_name` text and `lead_attorney_id` (profile uuid) where the old schema has `client_id` → `clients` and `attorney_id` → `users`. A `clients` and `vehicles` table must be added in Phase 3 before the Case pages can move.
- **Visibility shrinks by design**: non-admin users see only cases they are on. Overview and Analytics counts will drop for them; the old app showed everything to everyone.
- **Login becomes required** once `RequireAuth` is applied (Phase 2).
- **Vercel deploy without Phase 3–5 breaks every page** (no API).
- Two lockfiles (`package-lock.json`, `pnpm-lock.yaml`) can produce different installs on Vercel. Keep one (npm is the one in use).

## 7. Security concerns

Existing code:
1. **No authentication; every request is an admin.** Fine for a local demo only. Never expose the Express server publicly.
2. **Fallback to admin** for unknown users in `rbac.ts`. Must not survive into any shared environment.
3. **Authorization only in handlers**, no database-level enforcement; one forgotten check exposes everything.
4. **Guessable integer ids** across all tables.
5. **Activity log is editable** and stores actor names as free text.
6. SQL is parameterized; the dynamic `UPDATE ... SET` builders use fixed column names and the sort column is whitelisted. No injection found.
7. `OPENAI_API_KEY` is read server-side only. Good; keep all AI keys out of `VITE_` variables.
8. react-router-dom high-severity advisory (see section 3).

New foundation (this task) and how it answers them:
- RLS on every table, `anon` revoked, helper functions in a non-exposed `private` schema that only ever evaluate the caller (`auth.uid()`), never a user id passed in.
- Signup creates a bare profile. Metadata from signup is ignored for roles; tested with `{"role":"admin","is_super_admin":true}` in metadata → no access.
- Super admins live in their own table that no client can write.
- Owner role can only be granted, changed or removed by an owner; nobody changes their own role or status; admins can only *invite*, the user must accept.
- `created_by`, `actor_id`, `added_by`, `invited_by` are forced server-side; cases cannot move between organizations; activity logs are append-only.
- Private bucket, path bound to `{organization_id}/{case_id}/…` and checked against the real case; no update policy, so files cannot be overwritten or moved; signed URLs capped at 5 minutes.
- The browser client refuses to start with a secret or service-role key.

Open items, by design or not yet covered:
- An organization admin can invite any existing user id (they cannot activate them). Invite-by-email through an Edge Function is the intended path.
- Nothing stops removing the last owner of an organization; add a guard when an organization admin UI exists.
- Public sign-up should be **disabled** in the dashboard (signup grants nothing, but closed signup is cleaner for a law firm).
- Signed URLs are bearer links for their lifetime. Prefer `download()` through the authenticated client where possible.
- Storage path validation means files must be uploaded through `documentStorageService` (or the same path rule).

## 8. What was verified

| Check | Result |
| --- | --- |
| `tsc -p frontend` | Passes (0 errors) after adding `tsconfig.json` and fixing the one existing error |
| `vite build frontend` | Passes, before and after (same chunk-size warning as before) |
| Unit tests (`vitest run --project frontend`) | 6/6 config-validation tests pass |
| Migrations | All three apply cleanly to Postgres 17 (PGlite) with Supabase stubs |
| RLS attack suite (`node supabase/tests/rls-check.mjs`) | 79/79 pass |
| Supabase client | Demo mode logs "not connected" and runs as before; a build with a placeholder URL/key initializes the client with no errors |
| UI regression | Overview and Case Management render identically in the running app; no console errors |

Not verified: the migrations against a real Supabase project (no project or CLI available here). See `supabase/README.md` for the steps and the checks to run there.
