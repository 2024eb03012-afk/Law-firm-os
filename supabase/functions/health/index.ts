// health: system liveness & operator telemetry endpoint.
//
// - GET /functions/v1/health
//   Public liveness probe returning DB reachability, DB latency, and boolean
//   service configuration flags. Exposes zero PII, row data, or secret values.
//
// - GET /functions/v1/health?deep=1
//   Operator/admin telemetry probe. Requires either the `x-knight-worker-secret`
//   header OR a Bearer JWT belonging to an active org owner/admin or super_admin.
//   Returns queue backlog depths, stale lease counts, 24h AI run error rates,
//   cron schedule status, integration error counts, and secret presence booleans.
import { createClient } from '@supabase/supabase-js'
import postgres from 'postgres'
import { parseOrigins } from '../_shared/ai/schema.ts'
import { evaluateHealth, timingSafeEqualText, type DeepMetricsInput } from '../_shared/monitoring/health.ts'

const dbUrl = Deno.env.get('SUPABASE_DB_URL')
const sql = dbUrl ? postgres(dbUrl, { prepare: false, max: 2, idle_timeout: 20, connect_timeout: 10 }) : null

const allowedOrigins = parseOrigins(
  Deno.env.get('AI_ALLOWED_ORIGINS') ?? Deno.env.get('INVITE_REDIRECT_ORIGINS'),
)

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0]!,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-knight-worker-secret',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    Vary: 'Origin',
  }
}

function key(jsonEnv: string, legacyEnv: string): string | undefined {
  const raw = Deno.env.get(jsonEnv)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>
      if (parsed.default) return parsed.default
    } catch {
      // fall through
    }
  }
  return Deno.env.get(legacyEnv) ?? undefined
}

async function isAuthorizedForDeep(req: Request): Promise<boolean> {
  const workerSecret = Deno.env.get('AGENT_WORKER_SECRET') ?? ''
  const providedSecret = req.headers.get('x-knight-worker-secret') ?? ''
  if (workerSecret && providedSecret && timingSafeEqualText(providedSecret, workerSecret)) {
    return true
  }

  const authHeader = req.headers.get('Authorization') ?? ''
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
  const url = Deno.env.get('SUPABASE_URL')
  const publishable = key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
  if (!token || !url || !publishable || !sql) return false

  const client = createClient(url, publishable, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data.user) return false

  const rows = await sql<{ allowed: boolean }[]>`
    select (
      exists (select 1 from public.super_admins where user_id = ${data.user.id}::uuid)
      or exists (
        select 1 from public.organization_members
        where user_id = ${data.user.id}::uuid
          and status = 'active'
          and role in ('owner', 'admin', 'ops_manager')
      )
    ) as allowed
  `
  return Boolean(rows[0]?.allowed)
}

async function readDeepMetrics(): Promise<DeepMetricsInput | null> {
  if (!sql) return null

  const [agentRow] = await sql<{
    queued: number
    running: number
    waiting_approval: number
    failed_24h: number
    stale_leases: number
  }[]>`
    select
      count(*) filter (where status = 'queued')::int as queued,
      count(*) filter (where status = 'running')::int as running,
      count(*) filter (where status = 'waiting_approval')::int as waiting_approval,
      count(*) filter (where status = 'failed' and updated_at >= now() - interval '24 hours')::int as failed_24h,
      count(*) filter (where status = 'running' and lease_expires_at is not null and lease_expires_at < now())::int as stale_leases
    from public.agent_executions
  `

  const [emailRow] = await sql<{
    pending: number
    retry_scheduled: number
    unknown_outcome: number
    failed: number
  }[]>`
    select
      count(*) filter (where status = 'pending')::int as pending,
      count(*) filter (where status = 'retry_scheduled')::int as retry_scheduled,
      count(*) filter (where status = 'unknown_outcome')::int as unknown_outcome,
      count(*) filter (where status = 'failed')::int as failed
    from public.email_send_queue
  `

  const [aiRow] = await sql<{ total: number; failed: number }[]>`
    select
      count(*)::int as total,
      count(*) filter (where status = 'error' or status = 'failed')::int as failed
    from public.ai_runs
    where created_at >= now() - interval '24 hours'
  `

  const [integrationRow] = await sql<{ err_count: number }[]>`
    select count(*) filter (where status = 'error')::int as err_count
    from public.integration_connections
  `

  let cronJobActive = false
  try {
    const [cronRow] = await sql<{ active: boolean }[]>`
      select exists (
        select 1 from cron.job where jobname = 'knight-agent-worker' and active = true
      ) as active
    `
    cronJobActive = Boolean(cronRow?.active)
  } catch {
    cronJobActive = false
  }

  return {
    agentQueue: {
      queued: agentRow?.queued ?? 0,
      running: agentRow?.running ?? 0,
      waitingApproval: agentRow?.waiting_approval ?? 0,
      failedLast24h: agentRow?.failed_24h ?? 0,
      staleLeases: agentRow?.stale_leases ?? 0,
    },
    emailQueue: {
      pending: emailRow?.pending ?? 0,
      retryScheduled: emailRow?.retry_scheduled ?? 0,
      unknownOutcome: emailRow?.unknown_outcome ?? 0,
      failed: emailRow?.failed ?? 0,
    },
    aiRunsLast24h: {
      total: aiRow?.total ?? 0,
      failed: aiRow?.failed ?? 0,
    },
    integrationsInError: integrationRow?.err_count ?? 0,
    cronJobActive,
    secrets: {
      anthropicApiKey: Boolean(Deno.env.get('ANTHROPIC_API_KEY')),
      agentWorkerSecret: Boolean(Deno.env.get('AGENT_WORKER_SECRET')),
      googleClientId: Boolean(Deno.env.get('GOOGLE_CLIENT_ID')),
      googleClientSecret: Boolean(Deno.env.get('GOOGLE_CLIENT_SECRET')),
      gmailTokenEncryptionKey: Boolean(Deno.env.get('GMAIL_TOKEN_ENCRYPTION_KEY')),
      aiAllowedOrigins: Boolean(Deno.env.get('AI_ALLOWED_ORIGINS')),
      inviteRedirectOrigins: Boolean(Deno.env.get('INVITE_REDIRECT_ORIGINS')),
    },
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(req) })
  }
  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
    })
  }

  const url = new URL(req.url)
  const wantDeep = url.searchParams.get('deep') === '1' || url.searchParams.get('deep') === 'true'

  if (wantDeep && !(await isAuthorizedForDeep(req))) {
    return new Response(JSON.stringify({ error: 'Unauthorized for deep health metrics' }), {
      status: 401,
      headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
    })
  }

  let dbOk = false
  let dbLatencyMs: number | null = null
  if (sql) {
    const start = Date.now()
    try {
      await sql`select 1`
      dbOk = true
      dbLatencyMs = Date.now() - start
    } catch {
      dbOk = false
      dbLatencyMs = Date.now() - start
    }
  }

  const deep = wantDeep && dbOk ? await readDeepMetrics() : null
  const report = evaluateHealth(
    {
      dbOk,
      dbLatencyMs,
      aiConfigured: Boolean(Deno.env.get('ANTHROPIC_API_KEY')),
      workerSecretConfigured: Boolean(Deno.env.get('AGENT_WORKER_SECRET')),
    },
    deep,
  )

  return new Response(JSON.stringify(report), {
    status: report.ok ? 200 : 503,
    headers: {
      ...corsHeaders(req),
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  })
})
