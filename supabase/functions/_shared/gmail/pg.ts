// Gmail: connections, encrypted tokens, logging and sending. Server-side only.
//
// Sending rules (see also the migration 20261209110000_gmail_integration.sql):
// - Only approved messages are sent, and only from the composer's own
//   connected mailbox (sender_connection_id belongs to created_by, and its
//   address is the from_address the approver saw).
// - Before sending, the message is compared with the approval payload; any
//   difference stops the send.
// - A message is claimed by moving it from 'approved' to 'sending' in one
//   statement, so two workers can never send it twice.
// - 'sent' is recorded only when Gmail returned a message id. When the result
//   is unknown (timeout, 5xx), the message fails with send_result_unknown and
//   is never retried automatically.
import type postgres from 'postgres'
import {
  GoogleError, MAX_SEND_ATTEMPTS, backoffMinutes, refreshAccessToken, revokeToken, sendRaw, type Fetch,
} from './google.ts'
import { decryptToken, encryptToken, importTokenKey, TokenKeyError, type TokenKey } from './crypto.ts'
import { MessageError, buildMessage, parseRecipients, type Attachment } from './mime.ts'

type Sql = postgres.Sql
type Tx = postgres.TransactionSql

export type GmailConfig = { clientId: string; clientSecret: string; tokenKey: TokenKey; redirectUri: string }

/** Reads the Google client and encryption key from Edge Function Secrets. Null until they are configured. */
export async function loadConfig(env: (k: string) => string | undefined, redirectUri: string): Promise<GmailConfig | null> {
  const clientId = env('GOOGLE_CLIENT_ID')?.trim()
  const clientSecret = env('GOOGLE_CLIENT_SECRET')?.trim()
  const rawKey = env('GMAIL_TOKEN_ENCRYPTION_KEY')
  if (!clientId || !clientSecret || !rawKey) return null
  return { clientId, clientSecret, tokenKey: await importTokenKey(rawKey), redirectUri }
}

export type Connection = {
  id: string
  organization_id: string
  user_id: string
  email_address: string | null
  status: 'pending' | 'connected' | 'error' | 'revoked' | 'disconnected'
  scopes: string[]
  last_refreshed_at: string | null
}
const CONN_COLUMNS = 'id, organization_id, user_id, email_address, status, scopes, last_refreshed_at'

export type Perms = { member: boolean; emailSend: boolean; manage: boolean; caseAccess: boolean }

/** The user's permissions, evaluated by the database's own functions under the user's identity. */
export async function permissionsOf(sql: Sql, userId: string, organizationId: string, caseId: string | null = null): Promise<Perms> {
  const [row] = await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true),
                    set_config('request.jwt.claim.sub', ${userId}, true)`
    return await tx<Perms[]>`
      select exists (select 1 from public.organization_members m
                      where m.organization_id = ${organizationId} and m.user_id = ${userId} and m.status = 'active') as member,
             private.has_permission(${organizationId}, 'email.send') as "emailSend",
             private.has_permission(${organizationId}, 'integrations.manage') as manage,
             (${caseId}::uuid is null or private.can_access_case(${caseId}::uuid)) as "caseAccess"`
  })
  return row!
}

export type LogEntry = {
  organizationId: string
  userId: string | null
  connectionId?: string | null
  communicationId?: string | null
  event: 'oauth_started' | 'connected' | 'connect_failed' | 'token_refreshed' | 'token_refresh_failed' | 'send' | 'disconnected'
  status: 'succeeded' | 'failed' | 'denied' | 'retrying' | 'unknown'
  attempt?: number | null
  httpStatus?: number | null
  gmailMessageId?: string | null
  gmailThreadId?: string | null
  error?: string | null
  details?: Record<string, unknown>
  started?: number
}

/** Never throws: a logging failure must not change the result of the action. */
export async function logEvent(sql: Sql | Tx, e: LogEntry): Promise<void> {
  try {
    await sql`
      insert into public.email_logs (organization_id, user_id, connection_id, communication_id, event, status, attempt,
                                     http_status, gmail_message_id, gmail_thread_id, error, details, duration_ms)
      values (${e.organizationId}, ${e.userId}, ${e.connectionId ?? null}, ${e.communicationId ?? null}, ${e.event}, ${e.status},
              ${e.attempt ?? null}, ${e.httpStatus ?? null}, ${e.gmailMessageId ?? null}, ${e.gmailThreadId ?? null},
              ${e.error?.slice(0, 2000) ?? null}, ${sql.json((e.details ?? {}) as never)},
              ${e.started ? Date.now() - e.started : null})`
  } catch (err) {
    console.error('email log failed', err instanceof Error ? err.message : err)
  }
}

export async function getConnection(sql: Sql | Tx, organizationId: string, userId: string): Promise<Connection | null> {
  const [row] = await sql<Connection[]>`
    select ${sql.unsafe(CONN_COLUMNS)} from public.email_connections
     where organization_id = ${organizationId} and user_id = ${userId} and provider = 'gmail'`
  return row ?? null
}

export async function getConnectionById(sql: Sql | Tx, id: string): Promise<Connection | null> {
  const [row] = await sql<Connection[]>`select ${sql.unsafe(CONN_COLUMNS)} from public.email_connections where id = ${id}`
  return row ?? null
}

/** Store a new connection after a successful OAuth exchange (encrypts the refresh token). */
export async function saveConnection(sql: Sql, cfg: GmailConfig, p: {
  organizationId: string; userId: string; email: string; subject: string; scopes: string[]; refreshToken: string
}): Promise<Connection> {
  return await sql.begin(async (tx) => {
    const [conn] = await tx<Connection[]>`
      insert into public.email_connections (organization_id, user_id, provider, email_address, google_subject, scopes, status,
                                            last_error, connected_at, last_refreshed_at, disconnected_at)
      values (${p.organizationId}, ${p.userId}, 'gmail', ${p.email}, ${p.subject}, ${p.scopes}, 'connected', null, now(), now(), null)
      on conflict (organization_id, user_id, provider) do update
        set email_address = excluded.email_address, google_subject = excluded.google_subject, scopes = excluded.scopes,
            status = 'connected', last_error = null, connected_at = now(), last_refreshed_at = now(), disconnected_at = null
      returning ${tx.unsafe(CONN_COLUMNS)}`
    const enc = await encryptToken(cfg.tokenKey, conn!.id, p.refreshToken)
    await tx`insert into private.email_connection_tokens (connection_id, refresh_token) values (${conn!.id}, ${enc})
             on conflict (connection_id) do update set refresh_token = excluded.refresh_token, updated_at = now()`
    return conn!
  })
}

async function readRefreshToken(sql: Sql | Tx, cfg: GmailConfig, connectionId: string): Promise<string | null> {
  const [row] = await sql<Array<{ refresh_token: string }>>`
    select refresh_token from private.email_connection_tokens where connection_id = ${connectionId}`
  return row ? await decryptToken(cfg.tokenKey, connectionId, row.refresh_token) : null
}

async function markConnection(sql: Sql | Tx, id: string, status: Connection['status'], error: string | null) {
  await sql`update public.email_connections set status = ${status}, last_error = ${error?.slice(0, 1000) ?? null} where id = ${id}`
}

export class NotConnected extends Error {}

/**
 * A fresh access token for a connection. Access tokens are never stored; the
 * encrypted refresh token is used each time. A revoked grant marks the
 * connection 'revoked' so the user is asked to reconnect.
 */
export async function accessTokenFor(sql: Sql, cfg: GmailConfig, conn: Connection, fetchFn: Fetch, opts: { logSuccess?: boolean; actor?: string } = {}): Promise<string> {
  const started = Date.now()
  const log = (status: LogEntry['status'], error: string | null, httpStatus: number | null = null) =>
    logEvent(sql, { organizationId: conn.organization_id, userId: opts.actor ?? conn.user_id, connectionId: conn.id,
                    event: status === 'succeeded' ? 'token_refreshed' : 'token_refresh_failed', status, error, httpStatus, started })
  if (conn.status !== 'connected' && conn.status !== 'error') throw new NotConnected('Gmail is not connected. Connect it in Integrations → Gmail.')
  let refresh: string | null
  try {
    refresh = await readRefreshToken(sql, cfg, conn.id)
  } catch (err) {
    const msg = err instanceof TokenKeyError ? err.message : 'Stored token could not be read. Reconnect Gmail.'
    await markConnection(sql, conn.id, 'error', msg)
    await log('failed', msg)
    throw new NotConnected(msg)
  }
  if (!refresh) {
    await markConnection(sql, conn.id, 'error', 'No refresh token is stored. Reconnect Gmail.')
    throw new NotConnected('No refresh token is stored. Reconnect Gmail.')
  }
  try {
    const token = await refreshAccessToken(fetchFn, { clientId: cfg.clientId, clientSecret: cfg.clientSecret, refreshToken: refresh })
    if (token.refresh_token && token.refresh_token !== refresh) {
      const enc = await encryptToken(cfg.tokenKey, conn.id, token.refresh_token)
      await sql`update private.email_connection_tokens set refresh_token = ${enc}, updated_at = now() where connection_id = ${conn.id}`
    }
    await sql`update public.email_connections set status = 'connected', last_error = null, last_refreshed_at = now() where id = ${conn.id}`
    if (opts.logSuccess) await log('succeeded', null)
    return token.access_token
  } catch (err) {
    if (err instanceof GoogleError && (err.code === 'invalid_grant' || err.code === 'unauthorized_client' || err.code === 'invalid_client')) {
      const msg = err.code === 'invalid_grant' ? err.message : `Google rejected the app credentials (${err.code}).`
      await markConnection(sql, conn.id, err.code === 'invalid_grant' ? 'revoked' : 'error', msg)
      await log('failed', msg, err.status || null)
      throw new NotConnected(msg)
    }
    const msg = err instanceof Error ? err.message : 'Token refresh failed'
    await log('failed', msg, err instanceof GoogleError ? err.status || null : null)
    throw err
  }
}

/** Revoke at Google (best effort), delete the token, and mark the connection disconnected. */
export async function disconnect(sql: Sql, cfg: GmailConfig | null, conn: Connection, actor: string, fetchFn: Fetch): Promise<{ revoked: boolean }> {
  let revoked = false
  if (cfg) {
    try {
      const refresh = await readRefreshToken(sql, cfg, conn.id)
      if (refresh) revoked = await revokeToken(fetchFn, refresh)
    } catch { /* the token is deleted below either way */ }
  }
  await sql.begin(async (tx) => {
    await tx`delete from private.email_connection_tokens where connection_id = ${conn.id}`
    await tx`update public.email_connections set status = 'disconnected', disconnected_at = now(), last_error = null where id = ${conn.id}`
  })
  await logEvent(sql, { organizationId: conn.organization_id, userId: actor, connectionId: conn.id, event: 'disconnected', status: 'succeeded',
                        details: { revoked_at_google: revoked, by_owner: actor === conn.user_id } })
  return { revoked }
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------
export type SendJob = {
  id: string
  organization_id: string
  case_id: string
  created_by: string | null
  status: string
  to_address: string | null
  cc_address: string | null
  bcc_address: string | null
  from_address: string | null
  subject: string | null
  body: string | null
  attachments: Array<{ document_id: string; file_name: string; mime_type: string | null; size_bytes: number; storage_bucket: string; storage_path: string }>
  approval_id: string | null
  sender_connection_id: string | null
  send_attempts: number
}
const JOB_COLUMNS = `id, organization_id, case_id, created_by, status, to_address, cc_address, bcc_address, from_address, subject, body,
                     attachments, approval_id, sender_connection_id, send_attempts`

export type Download = (bucket: string, path: string) => Promise<Uint8Array>
export type SendResult = { status: 'sent' | 'retrying' | 'failed' | 'unknown'; messageId?: string; error?: string }

class Permanent extends Error {}

const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null)

/** The approval must be approved and describe exactly this message. */
function checkApproval(job: SendJob, approval: { status: string; payload: Record<string, unknown> } | undefined) {
  if (!approval || approval.status !== 'approved') throw new Permanent('This email no longer has an approval. Request approval again.')
  const p = approval.payload
  const ids = (Array.isArray(p.attachments) ? p.attachments : []).map((a) => String((a as { document_id?: unknown }).document_id))
  if (!same(p.to, job.to_address) || !same(p.cc, job.cc_address) || !same(p.bcc, job.bcc_address) || !same(p.subject, job.subject)
      || !same(p.body, job.body) || !same(p.from, job.from_address) || p.send_via !== 'gmail'
      || ids.join(',') !== job.attachments.map((a) => a.document_id).join(',')) {
    throw new Permanent('The email changed after it was approved. Request approval again.')
  }
}

/** Send one claimed message (status 'sending'). Records the outcome; never throws for Gmail errors. */
export async function sendClaimed(sql: Sql, cfg: GmailConfig, fetchFn: Fetch, download: Download, job: SendJob): Promise<SendResult> {
  const started = Date.now()
  const attempt = job.send_attempts
  const base = { organizationId: job.organization_id, userId: job.created_by, connectionId: job.sender_connection_id, communicationId: job.id, event: 'send' as const, attempt, started }
  const fail = async (error: string, opts: { unknown?: boolean; httpStatus?: number | null } = {}): Promise<SendResult> => {
    await sql`update public.communications
                 set status = 'failed', error = ${error.slice(0, 1000)}, lease_expires_at = null, next_attempt_at = null,
                     send_result_unknown = ${opts.unknown ?? false}
               where id = ${job.id} and status = 'sending'`
    await logEvent(sql, { ...base, status: opts.unknown ? 'unknown' : 'failed', error, httpStatus: opts.httpStatus ?? null })
    return { status: opts.unknown ? 'unknown' : 'failed', error }
  }

  try {
    if (!job.created_by) throw new Permanent('The author of this email no longer exists')
    const [approval] = job.approval_id
      ? await sql<Array<{ status: string; payload: Record<string, unknown> }>>`select status, payload from public.approvals where id = ${job.approval_id}`
      : []
    checkApproval(job, approval)

    const perms = await permissionsOf(sql, job.created_by, job.organization_id, job.case_id)
    if (!perms.member || !perms.emailSend || !perms.caseAccess) throw new Permanent('The author is no longer allowed to send email for this case')

    const conn = job.sender_connection_id ? await getConnectionById(sql, job.sender_connection_id) : null
    if (!conn || conn.user_id !== job.created_by || conn.organization_id !== job.organization_id) {
      throw new Permanent('The Gmail account used for approval is no longer connected. Reconnect Gmail and request approval again.')
    }
    if (!conn.email_address || conn.email_address.toLowerCase() !== (job.from_address ?? '').toLowerCase()) {
      throw new Permanent('A different Gmail account is connected now. Request approval again.')
    }

    const recipients = parseRecipients({ to: job.to_address, cc: job.cc_address, bcc: job.bcc_address })
    const attachments: Attachment[] = []
    for (const a of job.attachments) {
      const [doc] = await sql<Array<{ storage_bucket: string; storage_path: string; size_bytes: number }>>`
        select storage_bucket, storage_path, size_bytes from public.documents where id = ${a.document_id} and case_id = ${job.case_id}`
      if (!doc || doc.storage_path !== a.storage_path || doc.storage_bucket !== a.storage_bucket || Number(doc.size_bytes) !== Number(a.size_bytes)) {
        throw new Permanent(`The attachment "${a.file_name}" changed or was removed after approval`)
      }
      const bytes = await download(a.storage_bucket, a.storage_path)
      if (bytes.length !== Number(a.size_bytes)) throw new Permanent(`The attachment "${a.file_name}" does not match the approved file`)
      attachments.push({ fileName: a.file_name, mimeType: a.mime_type, bytes })
    }
    const raw = buildMessage({
      from: conn.email_address, recipients, subject: job.subject ?? '', body: job.body ?? '', attachments, reference: job.id,
    })

    let token = await accessTokenFor(sql, cfg, conn, fetchFn)
    let outcome = await sendRaw(fetchFn, token, raw)
    if (outcome.kind === 'auth') {
      token = await accessTokenFor(sql, cfg, conn, fetchFn)
      outcome = await sendRaw(fetchFn, token, raw)
    }

    switch (outcome.kind) {
      case 'sent': {
        await sql`update public.communications
                     set status = 'sent', sent_at = now(), external_message_id = ${outcome.id}, provider_thread_id = ${outcome.threadId},
                         error = null, lease_expires_at = null, next_attempt_at = null, send_result_unknown = false
                   where id = ${job.id} and status = 'sending'`
        await sql`update public.email_connections set last_used_at = now() where id = ${conn.id}`
        await logEvent(sql, { ...base, status: 'succeeded', httpStatus: 200, gmailMessageId: outcome.id, gmailThreadId: outcome.threadId,
                              details: { recipients: recipients.to.length + recipients.cc.length + recipients.bcc.length, attachments: attachments.length } })
        return { status: 'sent', messageId: outcome.id }
      }
      case 'retryable': {
        if (attempt >= MAX_SEND_ATTEMPTS) return await fail(`Gmail kept refusing the send: ${outcome.message}`, { httpStatus: outcome.status })
        await sql`update public.communications
                     set status = 'approved', error = ${outcome.message}, lease_expires_at = null,
                         next_attempt_at = now() + make_interval(mins => ${backoffMinutes(attempt)}::int)
                   where id = ${job.id} and status = 'sending'`
        await logEvent(sql, { ...base, status: 'retrying', error: outcome.message, httpStatus: outcome.status })
        return { status: 'retrying', error: outcome.message }
      }
      case 'unknown':
        return await fail(outcome.message, { unknown: true, httpStatus: outcome.status })
      case 'auth':
        return await fail('Gmail did not accept the access token. Reconnect Gmail.', { httpStatus: 401 })
      default:
        return await fail(`Gmail refused the email: ${outcome.message}`, { httpStatus: outcome.status })
    }
  } catch (err) {
    if (err instanceof Permanent || err instanceof MessageError || err instanceof NotConnected) return await fail(err.message)
    // Nothing reached Gmail (the failure was before or during token refresh): safe to retry later.
    const msg = err instanceof Error ? err.message : 'The send could not be prepared'
    if (attempt >= MAX_SEND_ATTEMPTS) return await fail(msg)
    await sql`update public.communications
                 set status = 'approved', error = ${msg.slice(0, 1000)}, lease_expires_at = null,
                     next_attempt_at = now() + make_interval(mins => ${backoffMinutes(attempt)}::int)
               where id = ${job.id} and status = 'sending'`
    await logEvent(sql, { ...base, status: 'retrying', error: msg })
    return { status: 'retrying', error: msg }
  }
}

/** Claim one specific approved message (used right after a retry). Null if someone else has it. */
export async function claimOne(sql: Sql, id: string): Promise<SendJob | null> {
  const [job] = await sql<SendJob[]>`
    update public.communications
       set status = 'sending', send_attempts = send_attempts + 1, lease_expires_at = now() + interval '3 minutes'
     where id = ${id} and send_via = 'gmail' and status = 'approved' and next_attempt_at <= now()
    returning ${sql.unsafe(JOB_COLUMNS)}`
  return job ?? null
}

/** Worker: send every due approved message. Returns how many were handled. */
export async function drainGmail(sql: Sql, cfg: GmailConfig | null, fetchFn: Fetch, download: Download, maxJobs = 10): Promise<number> {
  const jobs = await sql<SendJob[]>`select ${sql.unsafe(JOB_COLUMNS)} from private.email_claim_sends(${maxJobs})`
  for (const job of jobs) {
    if (!cfg) {
      await sql`update public.communications set status = 'failed', error = 'Gmail is not configured on the server yet', lease_expires_at = null,
                       next_attempt_at = null where id = ${job.id} and status = 'sending'`
      await logEvent(sql, { organizationId: job.organization_id, userId: job.created_by, communicationId: job.id, event: 'send', status: 'failed',
                            attempt: job.send_attempts, error: 'Gmail is not configured on the server yet' })
      continue
    }
    await sendClaimed(sql, cfg, fetchFn, download, job)
  }
  return jobs.length
}

/** The user asks to retry a failed message that still has its approval. */
export async function requeueForRetry(sql: Sql, id: string, userId: string, confirmNotSent: boolean): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const [m] = await sql<Array<{ created_by: string | null; status: string; send_via: string | null; send_result_unknown: boolean; approval_ok: boolean }>>`
    select c.created_by, c.status, c.send_via, c.send_result_unknown,
           exists (select 1 from public.approvals a where a.id = c.approval_id and a.status = 'approved') as approval_ok
      from public.communications c where c.id = ${id}`
  if (!m || m.send_via !== 'gmail') return { ok: false, status: 404, error: 'Email not found' }
  if (m.created_by !== userId) return { ok: false, status: 403, error: 'Only the person who wrote this email can retry it' }
  if (m.status !== 'failed') return { ok: false, status: 409, error: 'Only failed emails can be retried' }
  if (!m.approval_ok) return { ok: false, status: 409, error: 'This email needs a new approval before it can be sent' }
  if (m.send_result_unknown && !confirmNotSent) {
    return { ok: false, status: 409, error: 'Gmail may have sent this email already. Check your Gmail Sent folder, then confirm the retry.' }
  }
  // As the server: the queue trigger sets next_attempt_at and wakes the worker.
  const [row] = await sql`update public.communications set status = 'approved' where id = ${id} and status = 'failed' returning id`
  return row ? { ok: true } : { ok: false, status: 409, error: 'The email changed; reload and try again' }
}
