// agent-worker: the durable background worker for AI agent runs, approved
// Salesforce updates, Salesforce health checks and approved Gmail sends.
//
// It is woken by Postgres (pg_net when a run becomes due, pg_cron every 30
// seconds) with a shared secret header; it is never called from a browser.
// Each wake-up claims up to MAX_JOBS runs with a lease and advances them until
// the time budget is used up, then hands unfinished runs back to the queue.
//
// Security model:
// - Gateway JWT verification is off; the x-knight-worker-secret header must
//   match AGENT_WORKER_SECRET (constant-time comparison).
// - The worker connects to Postgres directly. Queue bookkeeping uses private
//   functions with no API grants; every agent read and write runs as the user
//   who started the run, under RLS (see _shared/agents/pg.ts).
// - The Anthropic key never leaves this function.
import postgres from 'postgres'
import { AnthropicAiProvider, DEFAULT_ANTHROPIC_MODEL } from '../_shared/ai/anthropic.ts'
import { createSupabaseGteEmbedder } from '../_shared/ai/embed.ts'
import { claimExecutions, createPgAgentBackend } from '../_shared/agents/pg.ts'
import { runExecution } from '../_shared/agents/runner.ts'
import { applyApprovedUpdates, runDueHealthChecks } from '../_shared/salesforce/pg.ts'
import { drainGmail } from '../_shared/gmail/pg.ts'
import { gmailConfig, storageDownloader } from '../_shared/gmail/env.ts'

const MAX_JOBS = 2
// Stop starting new model turns after this long; one turn can take a minute
// or more, and the platform ends background work at its wall-clock limit.
const TURN_BUDGET_MS = 70_000

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const x = enc.encode(a)
  const y = enc.encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

const dbUrl = Deno.env.get('SUPABASE_DB_URL')
const sql = dbUrl ? postgres(dbUrl, { prepare: false, max: 4, idle_timeout: 20, connect_timeout: 10 }) : null

/** Salesforce jobs: approved record updates and periodic health checks (Phase 8). */
async function drainSalesforce(workerId: string): Promise<void> {
  if (!sql) return
  try {
    const applied = await applyApprovedUpdates(sql, (input, init) => fetch(input, init))
    const checked = await runDueHealthChecks(sql, (input, init) => fetch(input, init))
    if (applied || checked) console.log(JSON.stringify({ worker: workerId, salesforceUpdates: applied, healthChecks: checked }))
  } catch (err) {
    console.error(JSON.stringify({ worker: workerId, salesforce: err instanceof Error ? err.message : String(err) }))
  }
}

/** Approved case email, sent from the author's own Gmail (one claim per message, never sent twice). */
async function drainEmail(workerId: string): Promise<void> {
  if (!sql) return
  try {
    const sent = await drainGmail(sql, await gmailConfig(), (input, init) => fetch(input, init), storageDownloader())
    if (sent) console.log(JSON.stringify({ worker: workerId, gmailSends: sent }))
  } catch (err) {
    console.error(JSON.stringify({ worker: workerId, gmail: err instanceof Error ? err.message : String(err) }))
  }
}

async function drain(workerId: string): Promise<void> {
  if (!sql) return
  await drainEmail(workerId)
  await drainSalesforce(workerId)
  const deadline = Date.now() + TURN_BUDGET_MS
  const claimed = await claimExecutions(sql, workerId, MAX_JOBS)
  if (claimed.length === 0) return

  const backend = createPgAgentBackend(sql, workerId)
  let provider: AnthropicAiProvider | null = null
  let configError: string | null = null
  try {
    provider = new AnthropicAiProvider({
      apiKey: Deno.env.get('ANTHROPIC_API_KEY'),
      defaultModel: Deno.env.get('ANTHROPIC_MODEL') || DEFAULT_ANTHROPIC_MODEL,
      fallbackModel: Deno.env.get('ANTHROPIC_FALLBACK_MODEL'),
    })
  } catch (err) {
    configError = err instanceof Error ? err.message : 'AI engine is pending configuration'
  }
  const embedder = createSupabaseGteEmbedder()

  await Promise.all(claimed.map(async (execution) => {
    try {
      if (!provider) {
        await backend.fail(execution, configError ?? 'AI engine is pending configuration', false)
        return
      }
      const outcome = await runExecution(execution, { backend, provider, embedder, now: Date.now, deadline })
      console.log(JSON.stringify({ worker: workerId, execution: execution.id, outcome }))
    } catch (err) {
      // the lease will expire and the run is retried by a later pass
      console.error(JSON.stringify({ worker: workerId, execution: execution.id, error: err instanceof Error ? err.message : String(err) }))
    }
  }))
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  const expected = Deno.env.get('AGENT_WORKER_SECRET') ?? ''
  const given = request.headers.get('x-knight-worker-secret') ?? ''
  if (expected.length < 32 || !timingSafeEqual(given, expected)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
  }
  if (!sql) {
    return new Response(JSON.stringify({ error: 'Worker database connection is not configured' }), { status: 500 })
  }

  const workerId = `agent-worker:${crypto.randomUUID()}`
  const work = drain(workerId).catch((err) => {
    console.error(JSON.stringify({ worker: workerId, error: err instanceof Error ? err.message : String(err) }))
  })
  if (typeof EdgeRuntime !== 'undefined') {
    EdgeRuntime.waitUntil(work)
    return new Response(JSON.stringify({ accepted: true }), { status: 202, headers: { 'Content-Type': 'application/json' } })
  }
  await work
  return new Response(JSON.stringify({ done: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
})
