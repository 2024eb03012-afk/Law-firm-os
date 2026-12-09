# Supabase setup — LawFirm OS

Steps you perform once per Supabase project. Nothing here runs automatically.

## 1. Create the project
1. Create a project at supabase.com (pick the region closest to the firm).
2. Save the database password in a password manager. It never goes in the repo.

## 2. Lock down Auth (Dashboard → Authentication)
- **Sign In / Providers → Email**: keep enabled. Turn **off** "Allow new users to sign up". Users are created by invitation or by an admin.
- **URL Configuration**: Site URL = the app URL (dev: `http://localhost:5199`; later your Vercel production URL). Redirect URLs: `http://localhost:5199/**`, `http://localhost:5173/**`, and later `https://*-yourteam.vercel.app/**`.
- **Emails → Templates**: every link goes to the app's `/auth/confirm` page with a token hash, which works in any browser (the default links only work in the browser that asked):
  - **Invite user**: `<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite">Accept the invitation</a>`
  - **Reset password**: `<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery">Choose a new password</a>`
  The page also accepts the default template links, so nothing breaks before the templates are changed.
- **Emails → SMTP Settings**: required before inviting anyone outside your Supabase team. The built-in sender only delivers to team members' addresses and is limited to a few emails an hour. Until SMTP is set, invitations fail with "Custom SMTP is pending configuration".
- **Passwords**: minimum length 10 or more (the app requires 10 with letters and numbers) and leaked-password protection on.

## 2b. Edge Function: invite-user
Owners and admins invite members from **Team & Access**. The browser calls the `invite-user` function, which verifies the caller's session, checks they are an active owner/admin, creates or finds the auth user with the server-side key, and inserts the membership *as the caller* so RLS and the membership guards still apply. The secret key exists only inside the function (Supabase injects it; nothing to configure).

```bash
npx supabase functions deploy invite-user --use-api --no-verify-jwt
```

`--no-verify-jwt` is required with the new API keys; the function verifies the JWT itself. Optional secret: `INVITE_REDIRECT_ORIGINS` (comma-separated, e.g. `https://app.knightlaw.com,http://localhost:5199`); email links can only point at these origins. Default: `http://localhost:5199,http://localhost:5173`. Unit tests: `node --test supabase/functions/_shared/invite.test.ts`.

## 2c. Edge Function: agent-worker (AI agents)
Agent runs are rows in `agent_executions`. The browser only inserts the row; the database checks the agent is enabled, the user's permission and matter access, then wakes `agent-worker` through `pg_net`. `pg_cron` also wakes it every 30 seconds (job `knight-agent-worker`) to pick up retries and recover runs whose worker died.

The worker connects to Postgres directly (`SUPABASE_DB_URL`, injected by Supabase). Queue bookkeeping uses `private.agent_*` functions that no API role can call. Every read and write an agent makes runs as the user who started the run (`set local role authenticated` with their id in `request.jwt.claims`), so RLS, guards and the audit log apply exactly as for that user. Drafted documents and messages are inserted as `pending_approval`, which opens the approval; nothing is sent.

Setup on a new project (the shared secret is generated once and never committed):

```bash
SECRET=$(openssl rand -hex 32)
npx supabase secrets set AGENT_WORKER_SECRET=$SECRET
# in the SQL editor, with your project ref:
#   select vault.create_secret('https://<ref>.supabase.co/functions/v1/agent-worker', 'agent_worker_url');
#   select vault.create_secret('<the same SECRET>', 'agent_worker_secret');
npx supabase functions deploy agent-worker --use-api --no-verify-jwt
```

Until both Vault secrets exist the wake-up does nothing and runs stay queued (pending configuration). To rotate the secret, update both places. Optional: `ANTHROPIC_MODEL` / `ANTHROPIC_FALLBACK_MODEL` as for `ai-chat`.

Agent definitions (input validation, output schema, what each agent may write) are in `supabase/functions/_shared/agents/definitions.ts`; the database seed is generated from it with `node supabase/functions/_shared/agents/seed.ts 2>/dev/null`. Tests: `node --test supabase/functions/_shared/agents/agents.test.ts`.

## 2d. Edge Functions: mcp and mcp-admin (Phase 7)
`mcp` is the LawFirm OS MCP server: `POST https://<ref>.supabase.co/functions/v1/mcp[?organization=<id>]`. `mcp-admin` stores external MCP server tokens in Vault and loads their tools. Both connect with `SUPABASE_DB_URL`, check tokens themselves, and need no other secrets.

```bash
npx supabase functions deploy mcp --use-api --no-verify-jwt
npx supabase functions deploy mcp-admin --use-api --no-verify-jwt
```

Turn on the OAuth server so MCP clients can sign people in: **Dashboard → Authentication → OAuth Server**. Enable it, and set the authorization path to `/oauth/consent`; it is resolved against the **Site URL**, which must be the app's address. Turn on dynamic client registration only if you want MCP clients to register themselves. Either way, an administrator must approve each client on the MCP page before it can reach any matter.

Tool definitions are in `supabase/functions/_shared/mcp/knight-tools.ts`; the database seed is generated with `node supabase/functions/_shared/mcp/seed.ts 2>/dev/null`. Tests: `node --test supabase/functions/_shared/mcp/mcp.test.ts`.

## 2e. Edge Function: salesforce (Phase 8)
`salesforce` connects one Salesforce org per organization. Deploy it with:

```bash
npx supabase functions deploy salesforce --use-api --no-verify-jwt
```

It needs no function secrets of its own. The consumer key and secret are entered by an administrator on **Integrations → Salesforce → Connection** and stored in Vault. In Salesforce, an administrator of the client's org does the following:

1. **Setup → External Client App Manager → New External Client App.** Enable OAuth. Set the callback URL to `https://<ref>.supabase.co/functions/v1/salesforce/callback`, the scopes to *Manage user data via APIs (api)* and *Perform requests at any time (refresh_token)*, and turn on *Require PKCE* and *Require secret for Web Server Flow*.
2. Give a dedicated integration user read access to the objects and fields the firm wants to see, and edit access only to the fields it may update.
3. Copy the consumer key and secret into the Connection tab, choose production or sandbox, enter the My Domain URL, then sign in as the integration user.

After an administrator signs in, the function inspects the org and shows which objects and fields are available. Administrators then choose which fields may be updated. Every update still needs approval in the Approval Center. The callback sends the browser back to an address listed in `AI_ALLOWED_ORIGINS`, so set that function secret to the production app address before going live.

Tests: `node --test supabase/functions/_shared/salesforce/salesforce.test.ts`.

## 2f. Company Knowledge Base
The **Knowledge Base** page (`/knowledge`) holds the firm's rules, policies, guidelines and reference material. Knowledge managers (`knowledge.manage`: owners, admins and operations managers by default) add PDF/DOCX/TXT/MD/CSV files, written text or web links; everyone with `knowledge.view` can read them. Each entry is a `documents` row with `kind = 'knowledge'` and no case. Files go to the private `firm-knowledge` storage bucket under `{organization_id}/`. `ingest-document` indexes every entry, and the AI chat, agents and MCP tools search it under RLS.

Links are fetched by the `knowledge-import-url` function, which blocks internal and private addresses, re-checks each redirect, and limits size (10 MB) and time (15 s). It saves a copy of the page as it is at that moment.

```bash
npx supabase functions deploy knowledge-import-url --use-api --no-verify-jwt
```

Tests: `node --test supabase/functions/_shared/knowledge/knowledge.test.ts`.

## 3. Apply the migrations
The Supabase CLI is a pinned dev dependency (v3), so use `npx supabase`. In v3, commands target the local stack by default; pass `--remote` for the linked project.

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push --remote --dry-run   # preview
npx supabase db push --remote             # applies supabase/migrations/* in order
```

Table privileges are explicit. The project shipped with Supabase's standard default privileges (anon and authenticated got ALL on every new table); `20261208160542_lock_down_default_privileges.sql` removed those defaults for objects created by `postgres` and re-granted each table only what its policies are written for (the comment in `20261208145310_data_api_grants.sql` claiming no auto-exposure was wrong). Every migration that creates a table must `grant` its privileges to `authenticated`, and `anon` gets nothing. The RLS suite runs without default grants, so a missing grant fails the tests. Check real privileges with `has_table_privilege()`; `information_schema.role_table_grants` hides some rows from the read-only role.

Or paste the three files into Dashboard → SQL Editor, in filename order.

`20261208000003_storage_legal_documents.sql` creates the private `legal-documents` bucket and its policies. If the SQL editor refuses the `storage.objects` policies, create them in Dashboard → Storage → Policies with the same expressions.

## 4. Create the first organization and super admin
Create your own user first: Dashboard → Authentication → Users → **Add user → Create new user** (email + password, "Auto Confirm User" on). This works even with sign-ups disabled and needs no email. Then in the SQL Editor:

```sql
-- your auth user id: Authentication → Users → copy UID
insert into public.super_admins (user_id, note) values ('<your-user-uuid>', 'platform owner');

insert into public.organizations (name, slug, created_by)
values ('Knight Law Group', 'knight-law-group', '<your-user-uuid>')
returning id;

insert into public.organization_members (organization_id, user_id, role, status)
values ('<org-id-from-above>', '<your-user-uuid>', 'owner', 'active');
```

Running in the SQL Editor (as `postgres`) bypasses the "invite only" rule on purpose; that is how the first owner is created. Later members are invited by an owner/admin from **Team & Access** and accept on the welcome screen (`accept_invitation`). The super admin row is optional; skip it if you only need to run the firm.

## 5. Frontend environment
Copy `frontend/.env.example` to `frontend/.env.local` and set:

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

On Vercel, add the same two variables under Project → Settings → Environment Variables (Production and Preview). Never add the secret / service_role key to any `VITE_` variable.

## 6. Types
After any schema change:

```bash
npx supabase gen types --remote --lang typescript --schema public > frontend/types/database.generated.ts
```

## 7. Verify on the real project
- `npx supabase db advisors --remote`: the only expected warning is `accept_invitation` being callable by signed-in users (intentional: it accepts only the caller's own invitation).
- Sign in at `/login`, open **Team & Access**, and check that a non-admin account cannot see that page or change members (the database refuses even if the UI is bypassed).
- Re-run the local attack suite after any policy change: `node supabase/tests/rls-check.mjs`.
- Spot-check with two test users in two organizations that neither can read the other's cases or files.
