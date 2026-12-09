// Salesforce: connection state, Vault credentials, logging, inspection, and
// the worker's jobs (approved updates, health checks). Server-side only.
//
// One organization-wide connection per organization (integration_connections,
// integration_key 'salesforce', user_id null). Non-secret settings live in its
// `config`; the consumer key/secret and tokens live in one Vault secret.
import type postgres from 'postgres'
import {
  SF_OBJECTS, SalesforceClient, SalesforceError, refreshAccessToken, sameValue, summarizeDescribe,
  type Fetch, type FieldValue, type ObjectSummary, type SfObject,
} from './api.ts'

type Sql = postgres.Sql
type Tx = postgres.TransactionSql

export type SfConfig = {
  login_url?: string
  instance_url?: string
  api_version?: string
  connected_as?: string
  inspected_at?: string
  objects?: Partial<Record<SfObject, ObjectSummary>>
  unavailable?: SfObject[]
  writable_fields?: Partial<Record<SfObject, string[]>>
  daily_api_remaining?: number
  daily_api_max?: number
}

export type Connection = {
  id: string
  organization_id: string
  status: 'pending_configuration' | 'connected' | 'error' | 'disconnected'
  config: SfConfig
  credentials_set_at: string | null
  external_account_id: string | null
  last_health_check_at: string | null
  last_error: string | null
}

export type Credentials = { client_id: string; client_secret: string; refresh_token?: string; access_token?: string }

const COLUMNS = 'id, organization_id, status, config, credentials_set_at, external_account_id, last_health_check_at, last_error'

/** Server-side writes: guards treat them as the server, audit triggers see the actor. */
export async function asServer(tx: Tx, actor: string | null) {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify(actor ? { sub: actor, role: 'service_role' } : { role: 'service_role' })}, true),
                  set_config('request.jwt.claim.sub', ${actor ?? ''}, true)`
}

export async function getConnection(sql: Sql | Tx, organizationId: string): Promise<Connection | null> {
  const [row] = await sql<Connection[]>`
    select ${sql.unsafe(COLUMNS)} from public.integration_connections
     where organization_id = ${organizationId} and integration_key = 'salesforce' and user_id is null`
  return row ?? null
}

export async function getConnectionById(sql: Sql | Tx, id: string): Promise<Connection | null> {
  const [row] = await sql<Connection[]>`select ${sql.unsafe(COLUMNS)} from public.integration_connections where id = ${id} and integration_key = 'salesforce'`
  return row ?? null
}

export async function ensureConnection(sql: Sql, organizationId: string, actor: string): Promise<Connection> {
  return await sql.begin(async (tx) => {
    await asServer(tx, actor)
    await tx`insert into public.integration_connections (organization_id, integration_key, display_name)
             values (${organizationId}, 'salesforce', 'Salesforce')
             on conflict on constraint integration_connections_unique do nothing`
    return (await getConnection(tx, organizationId))!
  })
}

export async function readCredentials(sql: Sql | Tx, connectionId: string): Promise<Credentials | null> {
  const [row] = await sql<Array<{ secret: string }>>`
    select d.decrypted_secret as secret from private.integration_connection_secrets s
      join vault.decrypted_secrets d on d.id = s.vault_secret_id
     where s.connection_id = ${connectionId}`
  if (!row) return null
  try {
    return JSON.parse(row.secret) as Credentials
  } catch {
    return null
  }
}

export async function writeCredentials(tx: Tx, connectionId: string, creds: Credentials) {
  await tx`select private.set_integration_secret(${connectionId}, ${JSON.stringify(creds)})`
}

export async function updateConnection(
  sql: Sql, id: string, actor: string | null,
  patch: { status?: Connection['status']; config?: SfConfig; error?: string | null; healthChecked?: boolean; credentialsSet?: boolean | null; connectedBy?: string; externalAccountId?: string | null; displayName?: string },
) {
  await sql.begin(async (tx) => {
    await asServer(tx, actor)
    await tx`
      update public.integration_connections set
        status = coalesce(${patch.status ?? null}::public.connection_status, status),
        config = coalesce(${patch.config ? tx.json(patch.config as never) : null}::jsonb, config),
        last_error = case when ${patch.error !== undefined} then ${patch.error ?? null} else last_error end,
        last_error_at = case when ${patch.error !== undefined} then (case when ${patch.error ?? null}::text is null then null else now() end) else last_error_at end,
        last_health_check_at = case when ${patch.healthChecked === true} then now() else last_health_check_at end,
        credentials_set_at = case when ${patch.credentialsSet === true} then now()
                                  when ${patch.credentialsSet === null} then null else credentials_set_at end,
        connected_by = case when ${patch.connectedBy ?? null}::uuid is not null then ${patch.connectedBy ?? null}::uuid else connected_by end,
        connected_at = case when ${patch.connectedBy ?? null}::uuid is not null then now() else connected_at end,
        external_account_id = case when ${patch.externalAccountId !== undefined} then ${patch.externalAccountId ?? null} else external_account_id end,
        display_name = coalesce(${patch.displayName ?? null}, display_name)
      where id = ${id}`
  })
}

export type LogEntry = {
  organizationId: string; connectionId: string | null; userId: string | null; action: string
  status: 'succeeded' | 'failed' | 'denied'; httpStatus?: number | null; error?: string | null; details?: Record<string, unknown>; started: number
}

export async function logCall(sql: Sql, e: LogEntry) {
  try {
    await sql`
      insert into public.integration_logs (organization_id, connection_id, integration_key, user_id, action, status, http_status, error, details, duration_ms)
      values (${e.organizationId}, ${e.connectionId}, 'salesforce', ${e.userId}, ${e.action}, ${e.status}, ${e.httpStatus ?? null},
              ${e.error?.slice(0, 1000) ?? null}, ${sql.json((e.details ?? {}) as never)}, ${Date.now() - e.started})`
  } catch (err) {
    console.error('integration log failed', err instanceof Error ? err.message : err)
  }
}

/** A REST client whose token refresh is persisted to Vault; a dead refresh token marks the connection as needing a reconnect. */
export function clientFor(sql: Sql, conn: Connection, creds: Credentials, fetchFn: Fetch): SalesforceClient {
  const cfg = conn.config
  if (conn.status !== 'connected' && conn.status !== 'error') throw new SalesforceError('Salesforce is not connected', 409, 'NOT_CONNECTED')
  if (!cfg.instance_url || !cfg.api_version || !cfg.login_url || !creds.refresh_token) {
    throw new SalesforceError('Salesforce is not connected', 409, 'NOT_CONNECTED')
  }
  return new SalesforceClient({
    fetch: fetchFn,
    instanceUrl: cfg.instance_url,
    apiVersion: cfg.api_version,
    accessToken: creds.access_token ?? null,
    refresh: async () => {
      try {
        const t = await refreshAccessToken(fetchFn, cfg.login_url!, { clientId: creds.client_id, clientSecret: creds.client_secret, refreshToken: creds.refresh_token! })
        creds.access_token = t.access_token
        if (t.refresh_token) creds.refresh_token = t.refresh_token
        await sql.begin(async (tx) => { await asServer(tx, null); await writeCredentials(tx, conn.id, creds) })
        return t.access_token
      } catch (err) {
        if (err instanceof SalesforceError && (err.code === 'invalid_grant' || err.code.startsWith('invalid_client'))) {
          await updateConnection(sql, conn.id, null, { status: 'error', error: err.message })
        }
        throw err
      }
    },
  })
}

/** Reads what the connected user can actually see: objects, their access flags and fields. */
export async function inspect(client: SalesforceClient, apiVersion: string): Promise<Pick<SfConfig, 'objects' | 'unavailable' | 'inspected_at' | 'api_version'>> {
  const global = await client.describeGlobal()
  const objects: Partial<Record<SfObject, ObjectSummary>> = {}
  const unavailable: SfObject[] = []
  for (const name of SF_OBJECTS) {
    const g = global.sobjects.find((o) => o.name === name)
    if (!g || !g.retrieveable) { unavailable.push(name); continue }
    objects[name] = summarizeDescribe(name, await client.describe(name))
  }
  return { objects, unavailable, inspected_at: new Date().toISOString(), api_version: apiVersion }
}

/** Keeps only writable-field choices that are still updateable after a new inspection. */
export function pruneWritable(cfg: SfConfig): Partial<Record<SfObject, string[]>> {
  const out: Partial<Record<SfObject, string[]>> = {}
  for (const name of SF_OBJECTS) {
    const s = cfg.objects?.[name]
    const chosen = cfg.writable_fields?.[name] ?? []
    if (s) out[name] = chosen.filter((f) => s.fields.some((x) => x.name === f && x.updateable))
  }
  return out
}

export async function healthCheck(sql: Sql, conn: Connection, fetchFn: Fetch, actor: string | null) {
  const started = Date.now()
  const creds = await readCredentials(sql, conn.id)
  try {
    if (!creds) throw new SalesforceError('Salesforce is not connected', 409, 'NOT_CONNECTED')
    const limits = await clientFor(sql, conn, creds, fetchFn).limits()
    const daily = limits.DailyApiRequests
    await updateConnection(sql, conn.id, actor, {
      status: 'connected', error: null, healthChecked: true,
      config: { ...conn.config, daily_api_remaining: daily?.Remaining, daily_api_max: daily?.Max },
    })
    await logCall(sql, { organizationId: conn.organization_id, connectionId: conn.id, userId: actor, action: 'health_check', status: 'succeeded', details: { daily_api_remaining: daily?.Remaining ?? null }, started })
    return { ok: true as const, dailyApiRemaining: daily?.Remaining ?? null, dailyApiMax: daily?.Max ?? null }
  } catch (err) {
    const e = err instanceof SalesforceError ? err : new SalesforceError(err instanceof Error ? err.message : 'Health check failed', 0, 'UNKNOWN')
    await updateConnection(sql, conn.id, actor, { status: 'error', error: e.message, healthChecked: true })
    await logCall(sql, { organizationId: conn.organization_id, connectionId: conn.id, userId: actor, action: 'health_check', status: 'failed', httpStatus: e.status || null, error: e.message, started })
    return { ok: false as const, error: e.message }
  }
}

// ---------------------------------------------------------------------------
// Worker jobs
// ---------------------------------------------------------------------------
type UpdateJob = {
  id: string; organization_id: string; connection_id: string | null; object_name: SfObject; record_id: string
  changes: Record<string, { from: FieldValue; to: FieldValue }>; attempts: number; requested_by: string | null; approval_id: string | null
}

const MAX_ATTEMPTS = 5

async function finishJob(sql: Sql, id: string, status: 'applied' | 'conflict' | 'failed' | 'queued', error: string | null, attempts: number) {
  await sql`
    update public.crm_updates set
      status = ${status}, error = ${error?.slice(0, 1000) ?? null}, lease_expires_at = null,
      applied_at = case when ${status} = 'applied' then now() else applied_at end,
      next_attempt_at = case when ${status} = 'queued' then now() + make_interval(mins => ${Math.min(60, 2 ** attempts)}::int) else null end
    where id = ${id}`
}

/**
 * Applies approved updates. Before writing, the record is read again: a field
 * whose Salesforce value is no longer what the approver saw is a conflict and
 * nothing is written. A field that already holds the new value counts as done,
 * so a retried attempt never writes twice.
 */
export async function applyApprovedUpdates(sql: Sql, fetchFn: Fetch, maxJobs = 5): Promise<number> {
  const jobs = await sql<UpdateJob[]>`select * from private.crm_claim_updates(${maxJobs})`
  for (const job of jobs) {
    const started = Date.now()
    const conn = job.connection_id ? await getConnectionById(sql, job.connection_id) : null
    const log = (status: 'succeeded' | 'failed', error: string | null, httpStatus: number | null, details: Record<string, unknown> = {}) =>
      logCall(sql, { organizationId: job.organization_id, connectionId: job.connection_id, userId: job.requested_by, action: 'apply_update', status, error, httpStatus, details: { object: job.object_name, update_id: job.id, ...details }, started })
    try {
      const creds = conn ? await readCredentials(sql, conn.id) : null
      if (!conn || !creds || conn.status === 'disconnected' || conn.status === 'pending_configuration') {
        throw new SalesforceError('Salesforce is not connected', 409, 'NOT_CONNECTED')
      }
      const client = clientFor(sql, conn, creds, fetchFn)
      const fields = Object.keys(job.changes)
      const current = await client.get(job.object_name, job.record_id, fields)
      const pending: Record<string, FieldValue> = {}
      const conflicts: string[] = []
      for (const f of fields) {
        const { from, to } = job.changes[f]!
        if (sameValue(current[f], to)) continue
        if (!sameValue(current[f], from)) conflicts.push(f)
        else pending[f] = to
      }
      if (conflicts.length) {
        const msg = `Changed in Salesforce after the request was made: ${conflicts.join(', ')}. Nothing was written; propose the update again.`
        await finishJob(sql, job.id, 'conflict', msg, job.attempts)
        await log('failed', msg, 409, { conflicts })
        continue
      }
      if (Object.keys(pending).length) await client.update(job.object_name, job.record_id, pending)
      await finishJob(sql, job.id, 'applied', null, job.attempts)
      await log('succeeded', null, 204, { fields })
    } catch (err) {
      const e = err instanceof SalesforceError ? err : new SalesforceError(err instanceof Error ? err.message : 'Update failed', 0, 'UNKNOWN')
      const retry = e.transient && job.attempts < MAX_ATTEMPTS
      await finishJob(sql, job.id, retry ? 'queued' : 'failed', e.message, job.attempts)
      await log('failed', e.message, e.status || null, { will_retry: retry })
    }
  }
  return jobs.length
}

/** Health checks for connections not checked in the last 15 minutes. */
export async function runDueHealthChecks(sql: Sql, fetchFn: Fetch, max = 5): Promise<number> {
  // Stamping first means two workers never check the same connection.
  const due = await sql<Connection[]>`
    update public.integration_connections c set last_health_check_at = now()
     where c.id in (select id from public.integration_connections
                     where integration_key = 'salesforce' and status = 'connected'
                       and (last_health_check_at is null or last_health_check_at < now() - interval '15 minutes')
                     limit ${max} for update skip locked)
    returning ${sql.unsafe(COLUMNS)}`
  for (const conn of due) await healthCheck(sql, conn, fetchFn, null)
  return due.length
}
