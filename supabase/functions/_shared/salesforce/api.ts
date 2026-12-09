// Salesforce REST API client (official REST API, OAuth 2.0 web server flow
// with PKCE). No dependencies, so it runs under Deno and Node tests alike.
//
// Rules this module enforces:
// - Only https My Domain / login hosts for OAuth, and only Salesforce hosts as
//   the instance the token response points at.
// - Only Account, Contact and Lead, and only fields the connected org's
//   describe calls returned (so field-level security in Salesforce applies).
// - SOQL is built from validated object and field names only; user search
//   text goes through parameterizedSearch, never into a query string.
// - An expired access token is refreshed once and the call retried.

export const SF_OBJECTS = ['Account', 'Contact', 'Lead'] as const
export type SfObject = (typeof SF_OBJECTS)[number]
export const OAUTH_SCOPES = 'api refresh_token'

/** Shown by default when the org has them; admins add writable fields on top. */
export const DEFAULT_FIELDS: Record<SfObject, string[]> = {
  Account: ['Id', 'Name', 'Type', 'Industry', 'Phone', 'Website', 'BillingCity', 'BillingState', 'LastModifiedDate'],
  Contact: ['Id', 'Name', 'FirstName', 'LastName', 'Email', 'Phone', 'MobilePhone', 'Title', 'AccountId', 'MailingCity', 'MailingState', 'LastModifiedDate'],
  Lead: ['Id', 'Name', 'FirstName', 'LastName', 'Company', 'Email', 'Phone', 'Status', 'LeadSource', 'City', 'State', 'LastModifiedDate'],
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export class SalesforceError extends Error {
  readonly status: number
  readonly code: string
  constructor(message: string, status: number, code: string) {
    super(message)
    this.name = 'SalesforceError'
    this.status = status
    this.code = code
  }
  /** Worth retrying later: rate limits, server errors, network failures. */
  get transient(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500 || this.code === 'REQUEST_LIMIT_EXCEEDED'
  }
}

// ---------------------------------------------------------------------------
// Hosts and ids
// ---------------------------------------------------------------------------
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,79}$/

/** The org's My Domain URL (or login/test.salesforce.com), as an https origin. */
export function normalizeLoginUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new SalesforceError('Enter the My Domain URL, for example https://yourfirm.my.salesforce.com', 400, 'INVALID_LOGIN_URL')
  }
  const host = url.hostname.toLowerCase()
  const allowed = host === 'login.salesforce.com' || host === 'test.salesforce.com' || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.my\.salesforce\.com$/.test(host)
  if (url.protocol !== 'https:' || !allowed || url.username || url.password || url.port) {
    throw new SalesforceError('Use your https My Domain URL ending in .my.salesforce.com (or login/test.salesforce.com)', 400, 'INVALID_LOGIN_URL')
  }
  return `https://${host}`
}

/** The instance URL from a token response must be a Salesforce host. */
export function assertInstanceUrl(raw: unknown): string {
  let url: URL
  try {
    url = new URL(String(raw))
  } catch {
    throw new SalesforceError('Salesforce returned an invalid instance URL', 502, 'INVALID_INSTANCE')
  }
  const host = url.hostname.toLowerCase()
  if (url.protocol !== 'https:' || url.port || !/(^|\.)(salesforce|force|cloudforce)\.com$/.test(host)) {
    throw new SalesforceError('Salesforce returned an unexpected instance address', 502, 'INVALID_INSTANCE')
  }
  return `https://${host}`
}

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'

/** Validates a record id and returns its 18-character form. */
export function toRecordId18(raw: string): string {
  const id = String(raw ?? '').trim()
  if (!/^[A-Za-z0-9]{15}([A-Za-z0-9]{3})?$/.test(id)) throw new SalesforceError('That is not a Salesforce record id', 400, 'INVALID_ID')
  if (id.length === 18) return id
  let suffix = ''
  for (let block = 0; block < 3; block++) {
    let bits = 0
    for (let i = 0; i < 5; i++) {
      const c = id[block * 5 + i]!
      if (c >= 'A' && c <= 'Z') bits |= 1 << i
    }
    suffix += ID_CHARS[bits]
  }
  return id + suffix
}

export function isSfObject(v: unknown): v is SfObject {
  return typeof v === 'string' && (SF_OBJECTS as readonly string[]).includes(v)
}

// ---------------------------------------------------------------------------
// PKCE and OAuth
// ---------------------------------------------------------------------------
function base64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function randomToken(bytes = 48): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

export function authorizeUrl(p: { loginUrl: string; clientId: string; redirectUri: string; state: string; challenge: string }): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    state: p.state,
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
    scope: OAUTH_SCOPES,
    prompt: 'login consent',
  })
  return `${p.loginUrl}/services/oauth2/authorize?${q}`
}

export type TokenResponse = { access_token: string; refresh_token?: string; instance_url: string; id?: string; scope?: string }

async function tokenCall(fetchFn: Fetch, loginUrl: string, form: Record<string, string>): Promise<TokenResponse> {
  let res: Response
  try {
    res = await fetchFn(`${loginUrl}/services/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
  } catch (err) {
    throw new SalesforceError(`Could not reach Salesforce: ${err instanceof Error ? err.message : 'network error'}`, 0, 'NETWORK')
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || typeof body.access_token !== 'string') {
    const code = String(body.error ?? 'TOKEN_ERROR')
    const message = code === 'invalid_grant'
      ? 'Salesforce no longer accepts the saved authorization. Connect Salesforce again.'
      : code === 'invalid_client' || code === 'invalid_client_id'
        ? 'Salesforce rejected the consumer key or secret. Check the External Client App settings.'
        : String(body.error_description ?? `Salesforce token request failed (${res.status})`)
    throw new SalesforceError(message, res.status || 400, code)
  }
  return { ...(body as unknown as TokenResponse), instance_url: assertInstanceUrl(body.instance_url) }
}

export function exchangeCode(fetchFn: Fetch, loginUrl: string, p: { clientId: string; clientSecret: string; redirectUri: string; code: string; verifier: string }) {
  return tokenCall(fetchFn, loginUrl, {
    grant_type: 'authorization_code', code: p.code, client_id: p.clientId, client_secret: p.clientSecret,
    redirect_uri: p.redirectUri, code_verifier: p.verifier,
  })
}

export function refreshAccessToken(fetchFn: Fetch, loginUrl: string, p: { clientId: string; clientSecret: string; refreshToken: string }) {
  return tokenCall(fetchFn, loginUrl, {
    grant_type: 'refresh_token', refresh_token: p.refreshToken, client_id: p.clientId, client_secret: p.clientSecret,
  })
}

export async function revokeToken(fetchFn: Fetch, loginUrl: string, token: string): Promise<void> {
  await fetchFn(`${loginUrl}/services/oauth2/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }).toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  }).catch(() => undefined)
}

// ---------------------------------------------------------------------------
// Describe results, kept as non-secret connection configuration
// ---------------------------------------------------------------------------
export type FieldSummary = {
  name: string; label: string; type: string; updateable: boolean; nillable: boolean; length: number; picklist?: string[]
}
export type ObjectSummary = {
  name: SfObject; label: string; queryable: boolean; searchable: boolean; updateable: boolean; fields: FieldSummary[]
}

const SKIP_TYPES = new Set(['address', 'location', 'base64', 'anyType', 'complexvalue', 'encryptedstring'])

export function summarizeDescribe(name: SfObject, d: Record<string, unknown>): ObjectSummary {
  const fields = ((d.fields as Array<Record<string, unknown>>) ?? [])
    .filter((f) => typeof f.name === 'string' && NAME.test(f.name as string) && !SKIP_TYPES.has(String(f.type)))
    .slice(0, 500)
    .map((f): FieldSummary => {
      const out: FieldSummary = {
        name: f.name as string, label: String(f.label ?? f.name).slice(0, 120), type: String(f.type),
        updateable: f.updateable === true, nillable: f.nillable === true, length: Number(f.length) || 0,
      }
      if (f.type === 'picklist' || f.type === 'multipicklist') {
        out.picklist = ((f.picklistValues as Array<{ value: string; active: boolean }>) ?? [])
          .filter((p) => p.active).map((p) => p.value).slice(0, 200)
      }
      return out
    })
  return {
    name, label: String(d.label ?? name), queryable: d.queryable === true, searchable: d.searchable === true,
    updateable: d.updateable === true, fields,
  }
}

/** Fields to read for an object: the defaults the org has, plus the writable fields. */
export function readFields(summary: ObjectSummary, writable: string[] = []): string[] {
  const have = new Set(summary.fields.map((f) => f.name))
  const out = ['Id']
  for (const f of [...DEFAULT_FIELDS[summary.name], ...writable]) if (have.has(f) && !out.includes(f)) out.push(f)
  return out
}

export function listSoql(summary: ObjectSummary, fields: string[], limit: number): string {
  if (!summary.queryable) throw new SalesforceError(`${summary.label} records cannot be queried with this connection`, 403, 'NOT_QUERYABLE')
  const have = new Set(summary.fields.map((f) => f.name))
  for (const f of fields) if (!NAME.test(f) || !have.has(f)) throw new SalesforceError(`Unknown field ${f}`, 400, 'INVALID_FIELD')
  const order = have.has('LastModifiedDate') ? 'LastModifiedDate DESC' : 'Id'
  const n = Math.max(1, Math.min(200, Math.floor(limit) || 25))
  return `SELECT ${fields.join(', ')} FROM ${summary.name} ORDER BY ${order} LIMIT ${n}`
}

export type FieldValue = string | number | boolean | null

/** Checks a proposed change against the org's field metadata and the admin's allowlist. */
export function validateChanges(summary: ObjectSummary, writable: string[], changes: Record<string, unknown>): Record<string, FieldValue> {
  if (!summary.updateable) throw new SalesforceError(`${summary.label} records cannot be updated with this connection`, 403, 'NOT_UPDATEABLE')
  const entries = Object.entries(changes ?? {})
  if (!entries.length) throw new SalesforceError('Nothing to change', 400, 'NO_CHANGES')
  if (entries.length > 20) throw new SalesforceError('Change at most 20 fields at a time', 400, 'TOO_MANY')
  const out: Record<string, FieldValue> = {}
  for (const [name, raw] of entries) {
    const f = summary.fields.find((x) => x.name === name)
    if (!f || !writable.includes(name)) throw new SalesforceError(`${name} is not open for updates. An administrator chooses writable fields.`, 403, 'FIELD_NOT_WRITABLE')
    if (!f.updateable) throw new SalesforceError(`${f.label} cannot be updated in Salesforce by this connection`, 403, 'FIELD_NOT_WRITABLE')
    out[name] = coerce(f, raw)
  }
  return out
}

function coerce(f: FieldSummary, raw: unknown): FieldValue {
  const bad = (why: string) => new SalesforceError(`${f.label}: ${why}`, 400, 'INVALID_VALUE')
  if (raw === null || raw === undefined || raw === '') {
    if (f.type === 'boolean') throw bad('choose yes or no')
    if (!f.nillable) throw bad('a value is required')
    return null
  }
  switch (f.type) {
    case 'boolean':
      if (typeof raw !== 'boolean') throw bad('must be yes or no')
      return raw
    case 'int': case 'double': case 'currency': case 'percent': {
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
      if (!Number.isFinite(n) || (f.type === 'int' && !Number.isInteger(n))) throw bad('must be a number')
      return n
    }
    case 'date':
      if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw bad('use YYYY-MM-DD')
      return raw
    case 'datetime':
      if (typeof raw !== 'string' || Number.isNaN(Date.parse(raw))) throw bad('must be a date and time')
      return new Date(raw).toISOString()
    default: {
      if (typeof raw !== 'string') throw bad('must be text')
      const s = raw.trim()
      if (f.length && s.length > f.length) throw bad(`at most ${f.length} characters`)
      if (f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw bad('must be an email address')
      if (f.type === 'picklist' && f.picklist && !f.picklist.includes(s)) throw bad('choose one of the allowed values')
      if (f.type === 'multipicklist' && f.picklist && s.split(';').some((v) => !f.picklist!.includes(v))) throw bad('choose from the allowed values')
      if (f.type === 'reference' && !/^[A-Za-z0-9]{15}([A-Za-z0-9]{3})?$/.test(s)) throw bad('must be a record id')
      return s
    }
  }
}

/** Values compare equal when Salesforce would store the same thing. */
export function sameValue(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => (v === undefined || v === '' ? null : typeof v === 'string' && !Number.isNaN(Date.parse(v)) && /T\d{2}:/.test(v) ? new Date(v).toISOString() : v)
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b))
}

// ---------------------------------------------------------------------------
// REST client
// ---------------------------------------------------------------------------
export type ClientOptions = {
  fetch: Fetch
  instanceUrl: string
  apiVersion: string
  accessToken: string | null
  /** Gets a new access token (and persists it). Called once per 401. */
  refresh: () => Promise<string>
}

export class SalesforceClient {
  private token: string | null
  private readonly o: ClientOptions
  constructor(o: ClientOptions) {
    this.o = o
    this.token = o.accessToken
  }

  private async request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
    if (!this.token) this.token = await this.o.refresh()
    let res: Response
    try {
      res = await this.o.fetch(`${this.o.instanceUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      })
    } catch (err) {
      throw new SalesforceError(`Could not reach Salesforce: ${err instanceof Error ? err.message : 'network error'}`, 0, 'NETWORK')
    }
    if (res.status === 401 && !retried) {
      this.token = await this.o.refresh()
      return this.request<T>(method, path, body, true)
    }
    if (res.status === 204) return undefined as T
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      const first = Array.isArray(data) ? (data[0] as { message?: string; errorCode?: string } | undefined) : (data as { message?: string; errorCode?: string } | null)
      throw new SalesforceError(first?.message ?? `Salesforce returned ${res.status}`, res.status, first?.errorCode ?? `HTTP_${res.status}`)
    }
    return data as T
  }

  private v(path: string) {
    return `/services/data/v${this.o.apiVersion}${path}`
  }

  /** Highest REST API version the org supports. */
  async latestVersion(): Promise<string> {
    const list = await this.request<Array<{ version: string }>>('GET', '/services/data/')
    const versions = list.map((v) => v.version).filter((v) => /^\d+\.\d$/.test(v)).sort((a, b) => Number(a) - Number(b))
    if (!versions.length) throw new SalesforceError('Salesforce did not report an API version', 502, 'NO_VERSION')
    return versions[versions.length - 1]!
  }

  describeGlobal() {
    return this.request<{ sobjects: Array<{ name: string; queryable: boolean; searchable: boolean; updateable: boolean; retrieveable: boolean }> }>('GET', this.v('/sobjects/'))
  }

  describe(object: SfObject) {
    return this.request<Record<string, unknown>>('GET', this.v(`/sobjects/${object}/describe/`))
  }

  async query(soql: string): Promise<Array<Record<string, unknown>>> {
    const r = await this.request<{ records: Array<Record<string, unknown>> }>('GET', this.v(`/query/?q=${encodeURIComponent(soql)}`))
    return r.records.map(stripAttributes)
  }

  /** Free-text search with parameterizedSearch: the text is a parameter, never query syntax. */
  async search(text: string, targets: Array<{ object: SfObject; fields: string[] }>, perObject: number): Promise<Array<Record<string, unknown> & { object: SfObject }>> {
    const q = new URLSearchParams({ q: text })
    for (const t of targets) {
      q.append('sobject', t.object)
      q.set(`${t.object}.fields`, t.fields.join(','))
      q.set(`${t.object}.limit`, String(perObject))
    }
    const r = await this.request<{ searchRecords: Array<Record<string, unknown> & { attributes?: { type?: string } }> }>('GET', this.v(`/parameterizedSearch/?${q}`))
    return (r.searchRecords ?? [])
      .filter((rec) => isSfObject(rec.attributes?.type))
      .map((rec) => ({ ...stripAttributes(rec), object: rec.attributes!.type as SfObject }))
  }

  async get(object: SfObject, id: string, fields: string[]) {
    return stripAttributes(await this.request<Record<string, unknown>>('GET', this.v(`/sobjects/${object}/${toRecordId18(id)}?fields=${fields.map(encodeURIComponent).join(',')}`)))
  }

  update(object: SfObject, id: string, values: Record<string, FieldValue>) {
    return this.request<void>('PATCH', this.v(`/sobjects/${object}/${toRecordId18(id)}`), values)
  }

  limits() {
    return this.request<Record<string, { Max: number; Remaining: number }>>('GET', this.v('/limits/'))
  }
}

function stripAttributes(r: Record<string, unknown>): Record<string, unknown> {
  const { attributes: _a, ...rest } = r
  return rest
}
