// salesforce: the Salesforce integration (official REST API, OAuth 2.0 web
// server flow with PKCE, through a Salesforce External Client App).
//
//   GET  /functions/v1/salesforce/callback      OAuth redirect from Salesforce
//   POST /functions/v1/salesforce { action, organizationId, ... }
//
// Administrators (integrations.manage): save_app, authorize, inspect,
//   set_writable_fields, health, disconnect.
// Members with crm.view: list, search, get (Account, Contact, Lead only).
// Members with crm.request_update: propose_update. It never writes to
//   Salesforce: it opens an approval, and the worker applies it after an
//   approver (not the requester) agrees.
//
// The consumer secret and tokens are kept in Supabase Vault and never returned.
// Every call is written to integration_logs (no record contents).
import { createClient } from '@supabase/supabase-js'
import postgres from 'postgres'
import { parseOrigins } from '../_shared/ai/schema.ts'
import {
  SF_OBJECTS, SalesforceClient, SalesforceError, assertInstanceUrl, authorizeUrl, exchangeCode, isSfObject, listSoql,
  normalizeLoginUrl, pkceChallenge, randomToken, readFields, revokeToken, sameValue, toRecordId18, validateChanges,
  type FieldValue, type SfObject,
} from '../_shared/salesforce/api.ts'
import {
  asServer, clientFor, ensureConnection, getConnection, healthCheck, inspect, logCall, pruneWritable, readCredentials,
  updateConnection, writeCredentials, type Connection, type SfConfig,
} from '../_shared/salesforce/pg.ts'

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '')
const CALLBACK_URL = `${SUPABASE_URL}/functions/v1/salesforce/callback`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const allowedOrigins = parseOrigins(Deno.env.get('AI_ALLOWED_ORIGINS') ?? Deno.env.get('INVITE_REDIRECT_ORIGINS'))
const dbUrl = Deno.env.get('SUPABASE_DB_URL')
const sql = dbUrl ? postgres(dbUrl, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10 }) : null
const sfFetch = (input: string, init?: RequestInit) => fetch(input, init)

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0]!,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  }
}
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(req), 'Content-Type': 'application/json' } })

function key(jsonEnv: string, legacyEnv: string): string | undefined {
  const raw = Deno.env.get(jsonEnv)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>
      if (parsed.default) return parsed.default
    } catch { /* fall through */ }
  }
  return Deno.env.get(legacyEnv) ?? undefined
}

class Denied extends Error {}

/** What the caller may do in the organization; checked by the database's own permission function. */
async function permissionsOf(userId: string, organizationId: string) {
  const [row] = await sql!.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true),
                    set_config('request.jwt.claim.sub', ${userId}, true)`
    return await tx<Array<{ member: boolean; manage: boolean; view: boolean; request: boolean }>>`
      select exists (select 1 from public.organization_members m
                      where m.organization_id = ${organizationId} and m.user_id = ${userId} and m.status = 'active') as member,
             private.has_permission(${organizationId}, 'integrations.manage') as manage,
             private.has_permission(${organizationId}, 'crm.view') as view,
             private.has_permission(${organizationId}, 'crm.request_update') as request`
  })
  return row!
}

function safeReturnTo(raw: unknown): string {
  try {
    const u = new URL(String(raw))
    if (allowedOrigins.includes(u.origin)) return `${u.origin}${u.pathname}`
  } catch { /* fall through */ }
  return `${allowedOrigins[0]}/integrations/salesforce`
}

// ---------------------------------------------------------------------------
// OAuth callback (no Supabase session: the user is identified by the state)
// ---------------------------------------------------------------------------
async function callback(url: URL): Promise<Response> {
  const state = url.searchParams.get('state') ?? ''
  const code = url.searchParams.get('code') ?? ''
  const back = (returnTo: string, params: Record<string, string>) =>
    new Response(null, { status: 303, headers: { Location: `${returnTo}?${new URLSearchParams(params)}` } })
  const fallback = `${allowedOrigins[0]}/integrations/salesforce`
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(state)) return back(fallback, { salesforce: 'error', reason: 'The sign-in link was not valid. Start again.' })

  const [st] = await sql!<Array<{ connection_id: string; user_id: string; code_verifier: string; return_to: string; expired: boolean }>>`
    delete from private.integration_oauth_states where state = ${state}
    returning connection_id, user_id, code_verifier, return_to, expires_at < now() as expired`
  if (!st) return back(fallback, { salesforce: 'error', reason: 'This sign-in was already used or has expired. Start again.' })
  if (st.expired) return back(st.return_to, { salesforce: 'error', reason: 'The sign-in took too long. Start again.' })

  const sfError = url.searchParams.get('error')
  const [conn] = await sql!<Connection[]>`select id, organization_id, status, config, credentials_set_at, external_account_id, last_health_check_at, last_error
                                            from public.integration_connections where id = ${st.connection_id}`
  if (!conn) return back(st.return_to, { salesforce: 'error', reason: 'The Salesforce connection no longer exists.' })
  const started = Date.now()
  const fail = async (reason: string, status = 0) => {
    await updateConnection(sql!, conn.id, st.user_id, { status: 'error', error: reason })
    await logCall(sql!, { organizationId: conn.organization_id, connectionId: conn.id, userId: st.user_id, action: 'connect', status: 'failed', httpStatus: status || null, error: reason, started })
    return back(st.return_to, { salesforce: 'error', reason })
  }
  if (sfError) return await fail(url.searchParams.get('error_description') ?? `Salesforce returned ${sfError}`)
  if (!code) return await fail('Salesforce did not return an authorization code.')

  // The person who started the sign-in must still be allowed to manage integrations.
  const perms = await permissionsOf(st.user_id, conn.organization_id)
  if (!perms.manage) return back(st.return_to, { salesforce: 'error', reason: 'You no longer have permission to connect integrations.' })

  const creds = await readCredentials(sql!, conn.id)
  if (!creds || !conn.config.login_url) return await fail('Save the External Client App details first.')
  try {
    const token = await exchangeCode(sfFetch, conn.config.login_url, {
      clientId: creds.client_id, clientSecret: creds.client_secret, redirectUri: CALLBACK_URL, code, verifier: st.code_verifier,
    })
    if (!token.refresh_token) return await fail('Salesforce did not issue a refresh token. Add the refresh_token scope to the External Client App.')
    const instanceUrl = assertInstanceUrl(token.instance_url)
    // Identity URL: https://login.salesforce.com/id/<orgId>/<userId>
    const idMatch = /\/id\/([A-Za-z0-9]{15,18})\/([A-Za-z0-9]{15,18})$/.exec(token.id ?? '')
    let connectedAs: string | undefined
    if (token.id && idMatch) {
      const who = await sfFetch(token.id, { headers: { Authorization: `Bearer ${token.access_token}` }, redirect: 'error', signal: AbortSignal.timeout(15_000) })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null) as { username?: string } | null
      connectedAs = typeof who?.username === 'string' ? who.username.slice(0, 200) : undefined
    }
    const newCreds = { ...creds, refresh_token: token.refresh_token, access_token: token.access_token }
    await sql!.begin(async (tx) => { await asServer(tx, st.user_id); await writeCredentials(tx, conn.id, newCreds) })

    // Inspect the org before anything else uses the connection.
    const probe = new SalesforceClient({ fetch: sfFetch, instanceUrl, apiVersion: '0.0', accessToken: token.access_token, refresh: () => Promise.reject(new SalesforceError('Session expired during setup', 401, 'INVALID_SESSION_ID')) })
    const apiVersion = await probe.latestVersion()
    const client = new SalesforceClient({ fetch: sfFetch, instanceUrl, apiVersion, accessToken: token.access_token, refresh: () => Promise.reject(new SalesforceError('Session expired during setup', 401, 'INVALID_SESSION_ID')) })
    const found = await inspect(client, apiVersion)
    const config: SfConfig = { ...conn.config, instance_url: instanceUrl, connected_as: connectedAs, ...found }
    config.writable_fields = pruneWritable(config)
    await updateConnection(sql!, conn.id, st.user_id, {
      status: 'connected', config, error: null, credentialsSet: true, connectedBy: st.user_id,
      externalAccountId: idMatch?.[1] ?? null, healthChecked: true,
    })
    await logCall(sql!, { organizationId: conn.organization_id, connectionId: conn.id, userId: st.user_id, action: 'connect', status: 'succeeded', details: { api_version: apiVersion, unavailable: found.unavailable }, started })
    return back(st.return_to, { salesforce: 'connected' })
  } catch (err) {
    const e = err instanceof SalesforceError ? err : new SalesforceError(err instanceof Error ? err.message : 'Connection failed', 0, 'UNKNOWN')
    return await fail(e.message, e.status)
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
type Body = Record<string, unknown> & { action?: string; organizationId?: string }

async function handle(body: Body, userId: string, origin: string): Promise<{ status: number; body: unknown }> {
  const organizationId = String(body.organizationId ?? '')
  if (!UUID.test(organizationId)) return { status: 400, body: { error: 'organizationId is required' } }
  const perms = await permissionsOf(userId, organizationId)
  if (!perms.member) return { status: 403, body: { error: 'Active organization membership is required' } }
  const action = String(body.action ?? '')
  const need = (ok: boolean) => { if (!ok) throw new Denied() }
  const started = Date.now()
  let conn = await getConnection(sql!, organizationId)

  const connected = async (apiVersion?: string) => {
    if (!conn || (conn.status !== 'connected' && conn.status !== 'error')) throw new SalesforceError('Salesforce is not connected yet. An administrator can connect it on the Salesforce page.', 409, 'NOT_CONNECTED')
    const creds = await readCredentials(sql!, conn.id)
    if (!creds) throw new SalesforceError('Salesforce is not connected', 409, 'NOT_CONNECTED')
    const c = apiVersion ? { ...conn, config: { ...conn.config, api_version: apiVersion } } : conn
    return clientFor(sql!, c, creds, sfFetch)
  }
  const summaryOf = (object: unknown) => {
    if (!isSfObject(object)) throw new SalesforceError('Choose Account, Contact or Lead', 400, 'INVALID_OBJECT')
    const s = conn?.config.objects?.[object]
    if (!s) throw new SalesforceError(`${object} is not available to this Salesforce connection`, 403, 'OBJECT_UNAVAILABLE')
    return s
  }
  const log = (status: 'succeeded' | 'failed' | 'denied', details: Record<string, unknown> = {}, error: string | null = null, httpStatus: number | null = null) =>
    logCall(sql!, { organizationId, connectionId: conn?.id ?? null, userId, action, status, details, error, httpStatus, started })

  try {
    switch (action) {
      case 'save_app': {
        need(perms.manage)
        const loginUrl = normalizeLoginUrl(String(body.loginUrl ?? ''))
        const clientId = String(body.clientId ?? '').trim()
        const clientSecret = String(body.clientSecret ?? '').trim()
        if (!/^[A-Za-z0-9._]{20,256}$/.test(clientId)) return { status: 400, body: { error: 'Enter the consumer key from the External Client App' } }
        if (clientSecret.length < 16 || clientSecret.length > 256) return { status: 400, body: { error: 'Enter the consumer secret from the External Client App' } }
        conn = await ensureConnection(sql!, organizationId, userId)
        const old = await readCredentials(sql!, conn.id)
        if (old?.refresh_token) await revokeToken(sfFetch, conn.config.login_url ?? loginUrl, old.refresh_token)
        await sql!.begin(async (tx) => { await asServer(tx, userId); await writeCredentials(tx, conn!.id, { client_id: clientId, client_secret: clientSecret }) })
        // New app details: the connection must be authorized (and inspected) again.
        await updateConnection(sql!, conn.id, userId, {
          status: 'pending_configuration', config: { login_url: loginUrl, writable_fields: conn.config.writable_fields }, error: null, credentialsSet: true, externalAccountId: null,
        })
        await log('succeeded', { login_url: loginUrl })
        return { status: 200, body: { ok: true } }
      }

      case 'authorize': {
        need(perms.manage)
        if (!conn?.config.login_url) return { status: 409, body: { error: 'Save the External Client App details first' } }
        const creds = await readCredentials(sql!, conn.id)
        if (!creds) return { status: 409, body: { error: 'Save the External Client App details first' } }
        const state = randomToken(32)
        const verifier = randomToken(48)
        await sql!`delete from private.integration_oauth_states where expires_at < now()`
        await sql!`insert into private.integration_oauth_states (state, connection_id, user_id, code_verifier, return_to)
                   values (${state}, ${conn.id}, ${userId}, ${verifier}, ${safeReturnTo(body.returnTo ?? origin)})`
        const url = authorizeUrl({ loginUrl: conn.config.login_url, clientId: creds.client_id, redirectUri: CALLBACK_URL, state, challenge: await pkceChallenge(verifier) })
        return { status: 200, body: { url } }
      }

      case 'inspect': {
        need(perms.manage)
        const version = await (await connected()).latestVersion()
        const found = await inspect(await connected(version), version)
        const config: SfConfig = { ...conn!.config, ...found }
        config.writable_fields = pruneWritable(config)
        await updateConnection(sql!, conn!.id, userId, { config, status: 'connected', error: null })
        await log('succeeded', { api_version: version, unavailable: found.unavailable })
        return { status: 200, body: { ok: true, apiVersion: version, unavailable: found.unavailable } }
      }

      case 'set_writable_fields': {
        need(perms.manage)
        const s = summaryOf(body.object)
        const fields = Array.isArray(body.fields) ? body.fields.map(String) : []
        const bad = fields.filter((f) => !s.fields.some((x) => x.name === f && x.updateable))
        if (bad.length) return { status: 400, body: { error: `Not updateable through this connection: ${bad.join(', ')}` } }
        const config: SfConfig = { ...conn!.config, writable_fields: { ...conn!.config.writable_fields, [s.name]: [...new Set(fields)].slice(0, 50) } }
        await updateConnection(sql!, conn!.id, userId, { config })
        await log('succeeded', { object: s.name, fields })
        return { status: 200, body: { ok: true } }
      }

      case 'health': {
        need(perms.manage)
        if (!conn) return { status: 409, body: { error: 'Salesforce is not set up' } }
        return { status: 200, body: await healthCheck(sql!, conn, sfFetch, userId) }
      }

      case 'disconnect': {
        need(perms.manage)
        if (!conn) return { status: 200, body: { ok: true } }
        const creds = await readCredentials(sql!, conn.id)
        if (creds?.refresh_token && conn.config.login_url) await revokeToken(sfFetch, conn.config.login_url, creds.refresh_token)
        await sql!.begin(async (tx) => {
          await asServer(tx, userId)
          await tx`delete from private.integration_connection_secrets where connection_id = ${conn!.id}`
          await tx`update public.crm_updates set status = 'failed', error = 'Salesforce was disconnected before this update was applied'
                    where connection_id = ${conn!.id} and status in ('queued', 'applying')`
        })
        await updateConnection(sql!, conn.id, userId, {
          status: 'disconnected', credentialsSet: null, error: null, externalAccountId: null,
          config: { login_url: conn.config.login_url, writable_fields: conn.config.writable_fields },
        })
        await log('succeeded')
        return { status: 200, body: { ok: true } }
      }

      case 'list': {
        need(perms.view)
        const s = summaryOf(body.object)
        const client = await connected()
        const records = await client.query(listSoql(s, readFields(s, conn!.config.writable_fields?.[s.name]), Number(body.limit ?? 25)))
        await log('succeeded', { object: s.name, count: records.length })
        return { status: 200, body: { object: s.name, records } }
      }

      case 'search': {
        need(perms.view)
        const text = String(body.query ?? '').trim()
        if (text.length < 2 || text.length > 100) return { status: 400, body: { error: 'Search for 2 to 100 characters' } }
        const wanted = Array.isArray(body.objects) && body.objects.length ? body.objects.filter(isSfObject) : [...SF_OBJECTS]
        const targets = wanted
          .map((o) => conn?.config.objects?.[o as SfObject])
          .filter((s): s is NonNullable<typeof s> => Boolean(s?.searchable))
          .map((s) => ({ object: s.name, fields: readFields(s) }))
        if (!targets.length) return { status: 403, body: { error: 'None of these objects can be searched through this connection' } }
        const client = await connected()
        const records = await client.search(text, targets, 20)
        await log('succeeded', { objects: targets.map((t) => t.object), count: records.length })
        return { status: 200, body: { records } }
      }

      case 'get': {
        need(perms.view)
        const s = summaryOf(body.object)
        const id = toRecordId18(String(body.id ?? ''))
        const client = await connected()
        const record = await client.get(s.name, id, readFields(s, conn!.config.writable_fields?.[s.name]))
        await log('succeeded', { object: s.name })
        return { status: 200, body: { object: s.name, record, writable: conn!.config.writable_fields?.[s.name] ?? [] } }
      }

      case 'propose_update': {
        need(perms.request)
        const s = summaryOf(body.object)
        const id = toRecordId18(String(body.id ?? ''))
        const values = validateChanges(s, conn!.config.writable_fields?.[s.name] ?? [], (body.changes ?? {}) as Record<string, unknown>)
        const reason = String(body.reason ?? '').trim().slice(0, 1000)
        const client = await connected()
        const current = await client.get(s.name, id, ['Id', ...(s.fields.some((f) => f.name === 'Name') ? ['Name'] : []), ...Object.keys(values)])
        const changes: Record<string, { from: FieldValue; to: FieldValue }> = {}
        for (const [f, to] of Object.entries(values)) {
          const from = (current[f] ?? null) as FieldValue
          if (!sameValue(from, to)) changes[f] = { from, to }
        }
        if (!Object.keys(changes).length) return { status: 400, body: { error: 'These values are already in Salesforce' } }
        const label = typeof current.Name === 'string' ? current.Name.slice(0, 300) : id
        const fieldLabels = Object.keys(changes).map((f) => s.fields.find((x) => x.name === f)?.label ?? f)
        const ids = await sql!.begin(async (tx) => {
          await asServer(tx, userId)
          const [upd] = await tx<Array<{ id: string }>>`
            insert into public.crm_updates (organization_id, connection_id, object_name, record_id, record_label, changes, requested_by)
            values (${organizationId}, ${conn!.id}, ${s.name}, ${id}, ${label}, ${tx.json(changes as never)}, ${userId}) returning id`
          const [appr] = await tx<Array<{ id: string }>>`
            insert into public.approvals (organization_id, kind, title, summary, entity_type, entity_id, payload, risk_level, requested_by, requested_via)
            values (${organizationId}, 'salesforce_write', ${`Update Salesforce ${s.label}: ${label}`.slice(0, 300)},
                    ${(reason ? `${reason}\n\n` : '') + `Fields: ${fieldLabels.join(', ')}`},
                    'crm_update', ${upd!.id},
                    ${tx.json({ object: s.name, object_label: s.label, record_id: id, record_label: label, changes, field_labels: Object.fromEntries(Object.keys(changes).map((f, i) => [f, fieldLabels[i]])), instance_url: conn!.config.instance_url } as never)},
                    'high', ${userId}, 'integration') returning id`
          await tx`update public.crm_updates set approval_id = ${appr!.id} where id = ${upd!.id}`
          return { updateId: upd!.id, approvalId: appr!.id }
        })
        await log('succeeded', { object: s.name, fields: Object.keys(changes), update_id: ids.updateId })
        return { status: 200, body: { ok: true, ...ids } }
      }

      default:
        return { status: 400, body: { error: 'Unknown action' } }
    }
  } catch (err) {
    if (err instanceof Denied) {
      await log('denied', {}, 'Permission denied')
      return { status: 403, body: { error: 'You do not have permission to do that' } }
    }
    if (err instanceof SalesforceError) {
      await log('failed', {}, err.message, err.status || null)
      return { status: err.status >= 400 && err.status < 500 ? err.status : 502, body: { error: err.message, code: err.code } }
    }
    throw err
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  const url = new URL(req.url)
  if (!sql || !SUPABASE_URL) return json(req, 500, { error: 'Salesforce environment is incomplete' })

  if (req.method === 'GET' && url.pathname.endsWith('/callback')) {
    try {
      return await callback(url)
    } catch (err) {
      console.error('salesforce callback failed', err instanceof Error ? err.message : err)
      return new Response(null, { status: 303, headers: { Location: `${allowedOrigins[0]}/integrations/salesforce?salesforce=error` } })
    }
  }
  if (req.method !== 'POST') return json(req, 405, { error: 'Method not allowed' })

  const publishable = key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
  if (!publishable) return json(req, 500, { error: 'Salesforce environment is incomplete' })
  const auth = req.headers.get('Authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!token) return json(req, 401, { error: 'Sign in first' })
  const client = createClient(SUPABASE_URL, publishable, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data?.user) return json(req, 401, { error: 'Your session has expired. Sign in again.' })

  let body: Body
  try {
    body = await req.json()
  } catch {
    return json(req, 400, { error: 'Request body must be JSON' })
  }
  try {
    const res = await handle(body, data.user.id, req.headers.get('Origin') ?? '')
    return json(req, res.status, res.body)
  } catch (err) {
    console.error('salesforce request failed', err instanceof Error ? err.message : err)
    return json(req, 500, { error: 'The Salesforce request could not be completed' })
  }
})
