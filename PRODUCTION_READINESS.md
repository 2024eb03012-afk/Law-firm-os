# Legal AI OS — Production Readiness & Step 12 Hardening Guide

Status: **Step 12 engineering deliverables complete and verified.**  
Linked dev project: `bbvejkaalbxjjpxbcpoy` (`ap-southeast-2`, Postgres 17).

---

## 1. Automated Verification Summary

Run the full readiness gate locally or against the linked Supabase project:

```bash
node scripts/prod-readiness.mjs
node scripts/prod-readiness.mjs --remote
```

Checks covered:
- `npx tsc -p frontend/tsconfig.json --noEmit` (strict frontend TypeScript check)
- `npx vitest run` (frontend unit tests)
- `node --test supabase/functions/_shared/**/*.test.ts` (all 10 Edge Function & AI evaluation suites, including `ai/evals.test.ts` and `monitoring/health.test.ts`)
- `cd frontend && npx vite build` (code-split production bundle + zero chunk-size warnings)
- `npm audit --omit=dev` (0 runtime vulnerabilities)
- `node supabase/tests/rls-check.mjs` (514-check multi-tenant & privilege isolation attack suite against live Postgres)

---

## 2. Backups & Disaster Recovery

1. **Logical Backups (`scripts/backup-db.sh`)**:
   ```bash
   chmod +x scripts/backup-db.sh
   ./scripts/backup-db.sh
   ```
   Dumps schema and data via `npx supabase db dump --remote` into `.backups/<UTC_TIMESTAMP>/` (gitignored) and writes a `SHA256SUMS` integrity manifest.
2. **Managed Backups & PITR (Supabase Dashboard)**:
   - Free tier provides no automated daily backups; upgrade to **Supabase Pro** before production launch for automated daily backups + Point-in-Time Recovery (PITR).
   - Storage buckets (`legal-documents`, `firm-knowledge`) hold immutable uploaded case/knowledge artifacts with no overwrite policy.

---

## 3. Monitoring & Telemetry

- **Liveness Probe (`GET /functions/v1/health`)**:
  Public health check confirming Postgres reachability, query latency (`latencyMs`), `ANTHROPIC_API_KEY`, and `AGENT_WORKER_SECRET` presence with zero PII or secret disclosure.
- **Deep Operator Telemetry (`GET /functions/v1/health?deep=1`)**:
  Authenticated via Bearer JWT (active `owner`, `admin`, `ops_manager`, or `super_admins`) or `x-knight-worker-secret`. Reports:
  - `agent_executions` queue backlog (`queued`, `running`, `waiting_approval`, 24h failures, `staleLeases`)
  - `email_send_queue` status (`pending`, `retry_scheduled`, `unknown_outcome`, `failed`)
  - Last-24h `ai_runs` volume and error rate
  - `cron.job` active status (`knight-agent-worker` every 30s)
  - `integration_connections` in error state
  - Boolean readiness of all required production Edge Function secrets
- **Frontend Fault Isolation**:
  Wrapped in [`ErrorBoundary.tsx`](frontend/components/ErrorBoundary.tsx) with route-level `React.lazy` chunks so a single route failure never crashes the workspace.

---

## 4. AI Safety & Evaluation Suite

Implemented in `supabase/functions/_shared/ai/evals.test.ts`:
- **Record grounding & non-fabrication**: validates strict citation rules, refusal of legal conclusions/fabricated statutes/VINs, and drafting `[GAP: ...]` + attorney review headers across all 4 `AiPurpose` modes.
- **Indirect prompt injection resistance**: ensures untrusted `<intake_notes>` / RAG chunk text cannot invoke unapproved write tools (`send_client_email`, raw SQL, etc.).
- **Strict matter isolation**: verifies cross-matter RAG queries only match `case_id = target` or firm-wide Company Knowledge (`case_id = null`), never other matters, and rejects non-UUID filter injections.
- **Refusal fallback & non-send enforcement**: verifies Opus -> Sonnet fallback behavior and confirms drafts always require human approval (`pending_approval`).

---

## 5. Production Go-Live Checklist (External Dashboard / CLI Steps)

1. **Deploy frontend to Vercel** (using [`frontend/vercel.json`](frontend/vercel.json) SPA rewrites + security headers):
   - Root Directory: `frontend` (or repo root building `frontend`)
   - Set environment variables in Vercel (**Production**):
     - `VITE_SUPABASE_URL` = `https://<project-ref>.supabase.co`
     - `VITE_SUPABASE_PUBLISHABLE_KEY` = `<sb_publishable_...>`
2. **Pin Supabase Edge Function production origins**:
   ```bash
   npx supabase secrets set \
     AI_ALLOWED_ORIGINS="https://<your-app>.vercel.app" \
     INVITE_REDIRECT_ORIGINS="https://<your-app>.vercel.app"
   ```
3. **Configure Supabase Auth Dashboard** (`Authentication`):
   - **Sign In / Email**: disable "Allow new users to sign up" (invite-only).
   - **URL Configuration**: set Site URL to `https://<your-app>.vercel.app` and add `https://<your-app>.vercel.app/**` to Redirect URLs.
   - **Password Security**: set minimum length >= 10 and enable **Leaked Password Protection** (clears `auth_leaked_password_protection` advisor).
   - **SMTP Settings**: configure Resend / Postmark / SES custom SMTP for team invitations & password resets.
   - **OAuth Server**: enable if exposing `/oauth/consent` for external MCP clients (`Claude Desktop`).
4. **Update OAuth Redirect URIs (when switching project ref from dev `bbvejkaalbxjjpxbcpoy` to a dedicated prod ref)**:
   - Google Cloud Console OAuth Redirect URI: `https://<prod-ref>.supabase.co/functions/v1/gmail-oauth-callback`
   - Salesforce External Client App Callback URL: `https://<prod-ref>.supabase.co/functions/v1/salesforce/callback`
