// Gmail integration tests: OAuth, token encryption and refresh, recipients and
// MIME, Gmail response handling, and the send pipeline's authorization and
// duplicate-send rules. Google and the database are replaced by fakes, so no
// real account or email is involved.
// Run: node --test supabase/functions/_shared/gmail/gmail.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  GMAIL_SEND_SCOPE, GoogleError, authorizeUrl, base64url, exchangeCode, hasSendScope, pkceChallenge, readIdToken,
  refreshAccessToken, sendRaw, type Fetch,
} from './google.ts'
import { decryptToken, encryptToken, importTokenKey, TokenKeyError } from './crypto.ts'
import { MessageError, buildMessage, parseAddressList, parseRecipients } from './mime.ts'
import { requeueForRetry, sendClaimed, type GmailConfig, type SendJob } from './pg.ts'

const KEY = Buffer.alloc(32, 7).toString('base64')
const OTHER_KEY = Buffer.alloc(32, 9).toString('base64')
const CLIENT_ID = 'client-123.apps.googleusercontent.com'

function idToken(claims: Record<string, unknown>): string {
  const enc = (o: unknown) => base64url(new TextEncoder().encode(JSON.stringify(o)))
  return `${enc({ alg: 'RS256' })}.${enc(claims)}.sig`
}
const goodClaims = () => ({ iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, nonce: 'n'.repeat(24), sub: '1234', email: 'Attorney@Example.com', email_verified: true })

type Call = { url: string; init?: RequestInit }
function fakeFetch(responses: Array<(c: Call) => Response | Promise<Response>>) {
  const calls: Call[] = []
  const fn: Fetch = async (url, init) => {
    const c = { url, init }
    calls.push(c)
    const next = responses.shift()
    if (!next) throw new Error(`unexpected fetch ${url}`)
    return await next(c)
  }
  return { fn, calls }
}
const jsonRes = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// ---------------------------------------------------------------------------
// OAuth
// ---------------------------------------------------------------------------
test('authorize URL asks only for openid, email and gmail.send, offline, with PKCE, state and nonce', () => {
  const u = new URL(authorizeUrl({ clientId: CLIENT_ID, redirectUri: 'https://x.supabase.co/functions/v1/gmail-oauth-callback', state: 's'.repeat(43), challenge: 'c'.repeat(43), nonce: 'n'.repeat(24) }))
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth')
  assert.deepEqual(u.searchParams.get('scope')!.split(' ').sort(), ['email', GMAIL_SEND_SCOPE, 'openid'].sort())
  assert.equal(u.searchParams.get('access_type'), 'offline')
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(u.searchParams.get('response_type'), 'code')
  assert.equal(u.searchParams.get('state'), 's'.repeat(43))
  assert.equal(u.searchParams.get('nonce'), 'n'.repeat(24))
  assert.match(u.searchParams.get('prompt')!, /consent/)
  assert.ok(!u.searchParams.get('scope')!.includes('gmail.readonly'))
})

test('PKCE challenge matches the RFC 7636 example', async () => {
  assert.equal(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
})

test('code exchange sends the verifier and redirect URI; refresh failures are classified', async () => {
  const f = fakeFetch([jsonRes(200, { access_token: 'at', refresh_token: 'rt', scope: `openid email ${GMAIL_SEND_SCOPE}`, id_token: 'x' })])
  const t = await exchangeCode(f.fn, { clientId: CLIENT_ID, clientSecret: 'sec', redirectUri: 'https://cb', code: 'abc', verifier: 'v'.repeat(43) })
  assert.equal(t.refresh_token, 'rt')
  const sent = new URLSearchParams(String(f.calls[0]!.init!.body))
  assert.equal(sent.get('grant_type'), 'authorization_code')
  assert.equal(sent.get('code_verifier'), 'v'.repeat(43))
  assert.equal(sent.get('redirect_uri'), 'https://cb')

  const r = fakeFetch([jsonRes(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' })])
  await assert.rejects(refreshAccessToken(r.fn, { clientId: CLIENT_ID, clientSecret: 's', refreshToken: 'rt' }),
    (e: unknown) => e instanceof GoogleError && e.code === 'invalid_grant' && /Reconnect Gmail/.test(e.message))
  const n = fakeFetch([() => { throw new TypeError('network down') }])
  await assert.rejects(refreshAccessToken(n.fn, { clientId: CLIENT_ID, clientSecret: 's', refreshToken: 'rt' }), (e: unknown) => e instanceof GoogleError && e.code === 'network')
})

test('ID token: issuer, audience, expiry, nonce and verified email are enforced', () => {
  assert.deepEqual(readIdToken(idToken(goodClaims()), { clientId: CLIENT_ID, nonce: 'n'.repeat(24) }), { sub: '1234', email: 'attorney@example.com' })
  const bad = (patch: Record<string, unknown>, re: RegExp) =>
    assert.throws(() => readIdToken(idToken({ ...goodClaims(), ...patch }), { clientId: CLIENT_ID, nonce: 'n'.repeat(24) }), re)
  bad({ nonce: 'other-nonce-value-000000' }, /could not be verified/)
  bad({ aud: 'someone-else' }, /not issued to this app/)
  bad({ iss: 'https://evil.example' }, /wrong issuer/)
  bad({ exp: 1000 }, /expired/)
  bad({ email_verified: false }, /not verified/)
  assert.throws(() => readIdToken(undefined, { clientId: CLIENT_ID, nonce: 'x' }), /identity token/)
})

test('gmail.send must actually be granted (Google lets people untick scopes)', () => {
  assert.equal(hasSendScope(`openid email ${GMAIL_SEND_SCOPE}`), true)
  assert.equal(hasSendScope('openid email'), false)
  assert.equal(hasSendScope(undefined), false)
})

// ---------------------------------------------------------------------------
// Token encryption
// ---------------------------------------------------------------------------
test('refresh tokens are encrypted, bound to their connection and key', async () => {
  const k = await importTokenKey(KEY)
  const enc = await encryptToken(k, 'conn-1', '1//refresh-token')
  assert.match(enc, /^v1:[0-9a-f]{8}:/)
  assert.ok(!enc.includes('refresh-token'))
  assert.notEqual(enc, await encryptToken(k, 'conn-1', '1//refresh-token'), 'random IV each time')
  assert.equal(await decryptToken(k, 'conn-1', enc), '1//refresh-token')
  await assert.rejects(decryptToken(k, 'conn-2', enc), TokenKeyError)
  await assert.rejects(decryptToken(await importTokenKey(OTHER_KEY), 'conn-1', enc), /different key/)
  const tampered = enc.slice(0, -2) + (enc.endsWith('A') ? 'BB' : 'AA')
  await assert.rejects(decryptToken(k, 'conn-1', tampered), TokenKeyError)
  await assert.rejects(importTokenKey(Buffer.alloc(16).toString('base64')), /32 bytes/)
  await assert.rejects(importTokenKey(undefined), /not set/)
})

// ---------------------------------------------------------------------------
// Recipients and MIME
// ---------------------------------------------------------------------------
test('recipients: plain addresses only, deduplicated, limited', () => {
  assert.deepEqual(parseAddressList('a@example.com, b@example.org; A@example.com\nc@sub.example.net'), ['a@example.com', 'b@example.org', 'c@sub.example.net'])
  assert.throws(() => parseAddressList('Jane <jane@example.com>'), MessageError)
  assert.throws(() => parseAddressList('jane@example.com\r\nBcc: spy@evil.com'), MessageError)
  assert.throws(() => parseAddressList('not-an-address'), MessageError)
  assert.throws(() => parseRecipients({ to: '' }), /at least one recipient/)
  const many = Array.from({ length: 51 }, (_, i) => `p${i}@example.com`).join(',')
  assert.throws(() => parseRecipients({ to: many }), /At most 50/)
})

test('MIME: no header injection, encoded subject, Bcc for Gmail, attachments', () => {
  const recipients = parseRecipients({ to: 'client@example.com', cc: 'para@example.com', bcc: 'file@example.com' })
  assert.throws(() => buildMessage({ from: 'att@example.com', recipients, subject: 'Hi\r\nBcc: spy@evil.com', body: 'x' }), /line breaks/)
  const raw = new TextDecoder().decode(buildMessage({
    from: 'att@example.com', recipients, subject: 'Résumé of your claim', body: 'Hello\nLine 2',
    attachments: [{ fileName: 'Repair order.pdf', mimeType: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4') }],
    reference: 'abc-123', boundary: 'B',
  }))
  assert.match(raw, /^From: att@example\.com\r\n/)
  assert.match(raw, /\r\nTo: client@example\.com\r\n/)
  assert.match(raw, /\r\nCc: para@example\.com\r\n/)
  assert.match(raw, /\r\nBcc: file@example\.com\r\n/)
  assert.match(raw, /\r\nSubject: =\?UTF-8\?B\?/)
  assert.match(raw, /Content-Type: multipart\/mixed; boundary="B"/)
  assert.match(raw, /Content-Disposition: attachment; filename="Repair order\.pdf"/)
  assert.match(raw, /X-LawFirm-OS-Reference: abc-123/)
  assert.ok(raw.trimEnd().endsWith('--B--'))
  const big = { fileName: 'big.bin', mimeType: null, bytes: new Uint8Array(18 * 1024 * 1024 + 1) }
  assert.throws(() => buildMessage({ from: 'att@example.com', recipients, subject: 's', body: 'b', attachments: [big] }), /18 MB/)
})

// ---------------------------------------------------------------------------
// Gmail answers
// ---------------------------------------------------------------------------
test('only a 200 with a message id counts as sent; ambiguous results are "unknown"', async () => {
  const raw = new TextEncoder().encode('x')
  const one = async (r: () => Response) => sendRaw(fakeFetch([r]).fn, 'at', raw)
  assert.deepEqual(await one(jsonRes(200, { id: 'm1', threadId: 't1' })), { kind: 'sent', id: 'm1', threadId: 't1' })
  assert.equal((await one(jsonRes(200, {}))).kind, 'unknown')
  assert.equal((await one(jsonRes(401, { error: { message: 'Invalid Credentials' } }))).kind, 'auth')
  assert.equal((await one(jsonRes(429, { error: { message: 'Too many' } }))).kind, 'retryable')
  assert.equal((await one(jsonRes(403, { error: { message: 'Rate', errors: [{ reason: 'userRateLimitExceeded' }] } }))).kind, 'retryable')
  assert.equal((await one(jsonRes(403, { error: { message: 'Insufficient Permission', errors: [{ reason: 'insufficientPermissions' }] } }))).kind, 'rejected')
  assert.equal((await one(jsonRes(400, { error: { message: 'Invalid To header' } }))).kind, 'rejected')
  assert.equal((await one(jsonRes(503, { error: { message: 'Backend Error' } }))).kind, 'unknown')
  assert.equal((await sendRaw(fakeFetch([() => { throw new TypeError('reset') }]).fn, 'at', raw)).kind, 'unknown')
})

// ---------------------------------------------------------------------------
// Send pipeline (fake database)
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>
type Handler = [RegExp, (values: unknown[]) => Row[]]
function fakeSql(handlers: Handler[]) {
  const log: Array<{ text: string; values: unknown[] }> = []
  const run = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.map((s, i) => s + (i < values.length ? (values[i] && typeof values[i] === 'object' && (values[i] as { __unsafe?: string }).__unsafe !== undefined ? (values[i] as { __unsafe: string }).__unsafe : '$') : '')).join('').replace(/\s+/g, ' ')
    log.push({ text, values })
    const h = handlers.find(([re]) => re.test(text))
    return Promise.resolve(h ? h[1](values) : [])
  }
  const sql = Object.assign(run, {
    begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
    json: (v: unknown) => v,
    unsafe: (s: string) => ({ __unsafe: s }),
  })
  return { sql: sql as never, log }
}

const CONN = { id: 'conn-1', organization_id: 'org-1', user_id: 'user-a', email_address: 'att@example.com', status: 'connected', scopes: [GMAIL_SEND_SCOPE], last_refreshed_at: null }
function job(patch: Partial<SendJob> = {}): SendJob {
  return {
    id: 'comm-1', organization_id: 'org-1', case_id: 'case-1', created_by: 'user-a', status: 'sending',
    to_address: 'client@example.com', cc_address: null, bcc_address: null, from_address: 'att@example.com',
    subject: 'Your claim', body: 'Hello', attachments: [], approval_id: 'appr-1', sender_connection_id: 'conn-1', send_attempts: 1, ...patch,
  }
}
const payloadFor = (j: SendJob) => ({ to: j.to_address, cc: j.cc_address, bcc: j.bcc_address, from: j.from_address, subject: j.subject, body: j.body, send_via: 'gmail', attachments: [] })

async function setup(opts: { job?: SendJob; approval?: Row | null; conn?: Row | null; perms?: Row } = {}) {
  const k = await importTokenKey(KEY)
  const cfg: GmailConfig = { clientId: CLIENT_ID, clientSecret: 'sec', tokenKey: k, redirectUri: 'https://cb' }
  const j = opts.job ?? job()
  const enc = await encryptToken(k, 'conn-1', 'rt-1')
  const db = fakeSql([
    [/from public\.approvals where id/, () => (opts.approval === null ? [] : [opts.approval ?? { status: 'approved', payload: payloadFor(j) }])],
    [/has_permission/, () => [opts.perms ?? { member: true, emailSend: true, manage: false, caseAccess: true }]],
    [/from public\.email_connections where id/, () => (opts.conn === null ? [] : [opts.conn ?? CONN])],
    [/from private\.email_connection_tokens/, () => [{ refresh_token: enc }]],
  ])
  return { cfg, db, j }
}
const noDownload = async () => { throw new Error('no attachments expected') }
const updates = (log: Array<{ text: string; values: unknown[] }>) => log.filter((l) => /update public\.communications/.test(l.text))
const emailLogs = (log: Array<{ text: string; values: unknown[] }>) => log.filter((l) => /insert into public\.email_logs/.test(l.text))

test('send: approved message goes out from the author mailbox and records the Gmail ids', async () => {
  const { cfg, db, j } = await setup()
  const g = fakeFetch([jsonRes(200, { access_token: 'at-1' }), jsonRes(200, { id: 'gmail-msg-1', threadId: 'thread-1' })])
  const r = await sendClaimed(db.sql, cfg, g.fn, noDownload, j)
  assert.deepEqual(r, { status: 'sent', messageId: 'gmail-msg-1' })
  assert.equal(g.calls.length, 2)
  assert.equal((g.calls[1]!.init!.headers as Record<string, string>).Authorization, 'Bearer at-1')
  const sentUpdate = updates(db.log).find((u) => /status = 'sent'/.test(u.text))!
  assert.ok(sentUpdate.values.includes('gmail-msg-1') && sentUpdate.values.includes('thread-1'))
  assert.match(sentUpdate.text, /where id = \$ and status = 'sending'/, 'only the claimed row is updated')
  assert.ok(emailLogs(db.log).some((l) => l.values.includes('succeeded') && l.values.includes('gmail-msg-1')))
})

test('send: nothing is sent when the email differs from what was approved', async () => {
  const j = job()
  const { cfg, db } = await setup({ job: j, approval: { status: 'approved', payload: { ...payloadFor(j), to: 'someone-else@example.com' } } })
  const g = fakeFetch([])
  const r = await sendClaimed(db.sql, cfg, g.fn, noDownload, j)
  assert.equal(r.status, 'failed')
  assert.match(r.error!, /changed after it was approved/)
  assert.equal(g.calls.length, 0)
})

test('send: nothing is sent without an approved approval', async () => {
  for (const approval of [null, { status: 'pending', payload: {} }, { status: 'rejected', payload: {} }]) {
    const { cfg, db, j } = await setup({ approval })
    const g = fakeFetch([])
    assert.equal((await sendClaimed(db.sql, cfg, g.fn, noDownload, j)).status, 'failed')
    assert.equal(g.calls.length, 0)
  }
})

test("send: never through another person's mailbox", async () => {
  const cases: Array<Parameters<typeof setup>[0]> = [
    { conn: { ...CONN, user_id: 'user-b' } },                       // connection belongs to someone else
    { conn: { ...CONN, email_address: 'other@example.com' } },        // a different account than the approver saw
    { conn: null },                                                   // disconnected and removed
    { perms: { member: true, emailSend: false, manage: false, caseAccess: true } }, // lost permission
    { perms: { member: false, emailSend: true, manage: false, caseAccess: true } }, // left the organization
  ]
  for (const c of cases) {
    const { cfg, db, j } = await setup(c)
    const g = fakeFetch([])
    const r = await sendClaimed(db.sql, cfg, g.fn, noDownload, j)
    assert.equal(r.status, 'failed', JSON.stringify(c))
    assert.equal(g.calls.length, 0)
  }
})

test('send: an expired access token is refreshed once and the send retried', async () => {
  const { cfg, db, j } = await setup()
  const g = fakeFetch([
    jsonRes(200, { access_token: 'at-old' }), jsonRes(401, { error: { message: 'Invalid Credentials' } }),
    jsonRes(200, { access_token: 'at-new' }), jsonRes(200, { id: 'gmail-msg-2', threadId: 't' }),
  ])
  assert.equal((await sendClaimed(db.sql, cfg, g.fn, noDownload, j)).status, 'sent')
  assert.equal((g.calls[3]!.init!.headers as Record<string, string>).Authorization, 'Bearer at-new')
})

test('send: a revoked Google grant fails the email and marks the connection revoked', async () => {
  const { cfg, db, j } = await setup()
  const g = fakeFetch([jsonRes(400, { error: 'invalid_grant' })])
  const r = await sendClaimed(db.sql, cfg, g.fn, noDownload, j)
  assert.equal(r.status, 'failed')
  assert.ok(db.log.some((l) => /update public\.email_connections set status = \$/.test(l.text) && l.values.includes('revoked')))
  assert.equal(g.calls.length, 1, 'no send attempted')
})

test('send: Gmail 5xx is "unknown" and is not retried (no duplicate email)', async () => {
  const { cfg, db, j } = await setup()
  const g = fakeFetch([jsonRes(200, { access_token: 'at' }), jsonRes(503, { error: { message: 'Backend Error' } })])
  const r = await sendClaimed(db.sql, cfg, g.fn, noDownload, j)
  assert.equal(r.status, 'unknown')
  const u = updates(db.log).at(-1)!
  assert.match(u.text, /status = 'failed'/)
  assert.ok(u.values.includes(true), 'send_result_unknown is set')
  assert.equal(g.calls.length, 2)
})

test('send: rate limits are retried later with backoff, up to the attempt limit', async () => {
  const { cfg, db, j } = await setup()
  const g = fakeFetch([jsonRes(200, { access_token: 'at' }), jsonRes(429, { error: { message: 'Too many' } })])
  assert.equal((await sendClaimed(db.sql, cfg, g.fn, noDownload, j)).status, 'retrying')
  assert.match(updates(db.log).at(-1)!.text, /status = 'approved'.*make_interval/)

  const last = await setup({ job: job({ send_attempts: 5 }) })
  const g2 = fakeFetch([jsonRes(200, { access_token: 'at' }), jsonRes(429, { error: { message: 'Too many' } })])
  assert.equal((await sendClaimed(last.db.sql, last.cfg, g2.fn, noDownload, last.j)).status, 'failed')
})

test('send: attachments must still match the approved files', async () => {
  const att = { document_id: 'doc-1', file_name: 'Repair order.pdf', mime_type: 'application/pdf', size_bytes: 8, storage_bucket: 'legal-documents', storage_path: 'org-1/case-1/a.pdf' }
  const j = job({ attachments: [att] })
  const approval = { status: 'approved', payload: { ...payloadFor(j), attachments: [{ document_id: 'doc-1' }] } }
  const k = await importTokenKey(KEY)
  const enc = await encryptToken(k, 'conn-1', 'rt-1')
  const make = (docRow: Row | null) => fakeSql([
    [/from public\.approvals where id/, () => [approval]],
    [/has_permission/, () => [{ member: true, emailSend: true, manage: false, caseAccess: true }]],
    [/from public\.email_connections where id/, () => [CONN]],
    [/from private\.email_connection_tokens/, () => [{ refresh_token: enc }]],
    [/from public\.documents where id/, () => (docRow ? [docRow] : [])],
  ])
  const cfg: GmailConfig = { clientId: CLIENT_ID, clientSecret: 'sec', tokenKey: k, redirectUri: 'https://cb' }

  const ok = make({ storage_bucket: 'legal-documents', storage_path: 'org-1/case-1/a.pdf', size_bytes: 8 })
  const g = fakeFetch([jsonRes(200, { access_token: 'at' }), jsonRes(200, { id: 'm', threadId: 't' })])
  assert.equal((await sendClaimed(ok.sql, cfg, g.fn, async () => new TextEncoder().encode('%PDF-1.4'), j)).status, 'sent')
  assert.match(new TextDecoder().decode(g.calls[1]!.init!.body as Uint8Array), /filename="Repair order\.pdf"/)

  const replaced = make({ storage_bucket: 'legal-documents', storage_path: 'org-1/case-1/a.pdf', size_bytes: 99 })
  const g2 = fakeFetch([])
  const r2 = await sendClaimed(replaced.sql, cfg, g2.fn, async () => new Uint8Array(8), j)
  assert.equal(r2.status, 'failed')
  assert.match(r2.error!, /changed or was removed/)
  assert.equal(g2.calls.length, 0)
})

test('retry: author only, needs approval, and confirmation when Gmail may have sent it', async () => {
  const row = (patch: Row) => fakeSql([
    [/from public\.communications c where c\.id/, () => [{ created_by: 'user-a', status: 'failed', send_via: 'gmail', send_result_unknown: false, approval_ok: true, ...patch }]],
    [/update public\.communications set status = 'approved'/, () => [{ id: 'comm-1' }]],
  ])
  assert.deepEqual(await requeueForRetry(row({}).sql, 'comm-1', 'user-a', false), { ok: true })
  assert.equal((await requeueForRetry(row({}).sql, 'comm-1', 'user-b', false) as { status: number }).status, 403)
  assert.equal((await requeueForRetry(row({ approval_ok: false }).sql, 'comm-1', 'user-a', false) as { status: number }).status, 409)
  assert.equal((await requeueForRetry(row({ status: 'sent' }).sql, 'comm-1', 'user-a', false) as { status: number }).status, 409)
  const unknown = await requeueForRetry(row({ send_result_unknown: true }).sql, 'comm-1', 'user-a', false)
  assert.match((unknown as { error: string }).error, /Sent folder/)
  assert.deepEqual(await requeueForRetry(row({ send_result_unknown: true }).sql, 'comm-1', 'user-a', true), { ok: true })
})
