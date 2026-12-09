// Unit tests for the Salesforce API module (no network: fetch is faked).
//   node --test supabase/functions/_shared/salesforce/salesforce.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SalesforceClient, SalesforceError, assertInstanceUrl, authorizeUrl, exchangeCode, listSoql, normalizeLoginUrl,
  pkceChallenge, readFields, sameValue, summarizeDescribe, toRecordId18, validateChanges, type Fetch,
} from './api.ts'

const json = (status: number, body: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const CONTACT = summarizeDescribe('Contact', {
  label: 'Contact', queryable: true, searchable: true, updateable: true,
  fields: [
    { name: 'Id', label: 'Contact ID', type: 'id', updateable: false, nillable: false, length: 18 },
    { name: 'Name', label: 'Full Name', type: 'string', updateable: false, nillable: false, length: 121 },
    { name: 'Email', label: 'Email', type: 'email', updateable: true, nillable: true, length: 80 },
    { name: 'Phone', label: 'Phone', type: 'phone', updateable: true, nillable: true, length: 40 },
    { name: 'LastName', label: 'Last Name', type: 'string', updateable: true, nillable: false, length: 80 },
    { name: 'LeadSource', label: 'Lead Source', type: 'picklist', updateable: true, nillable: true, length: 255,
      picklistValues: [{ value: 'Web', active: true }, { value: 'Old', active: false }] },
    { name: 'HasOptedOutOfEmail', label: 'Email Opt Out', type: 'boolean', updateable: true, nillable: false, length: 0 },
    { name: 'MailingAddress', label: 'Mailing Address', type: 'address', updateable: false, nillable: true, length: 0 },
    { name: 'LastModifiedDate', label: 'Last Modified', type: 'datetime', updateable: false, nillable: false, length: 0 },
  ],
})

test('only Salesforce login hosts are accepted for OAuth', () => {
  assert.equal(normalizeLoginUrl('https://acme.my.salesforce.com/'), 'https://acme.my.salesforce.com')
  assert.equal(normalizeLoginUrl('https://acme--dev.sandbox.my.salesforce.com'), 'https://acme--dev.sandbox.my.salesforce.com')
  assert.equal(normalizeLoginUrl('https://test.salesforce.com'), 'https://test.salesforce.com')
  for (const bad of ['http://acme.my.salesforce.com', 'https://acme.my.salesforce.com.evil.com', 'https://evil.com', 'https://u:p@acme.my.salesforce.com', 'https://acme.my.salesforce.com:8443', 'nonsense']) {
    assert.throws(() => normalizeLoginUrl(bad), SalesforceError, bad)
  }
})

test('the instance URL from Salesforce must be a Salesforce host', () => {
  assert.equal(assertInstanceUrl('https://acme.my.salesforce.com'), 'https://acme.my.salesforce.com')
  assert.equal(assertInstanceUrl('https://na1.salesforce.com/'), 'https://na1.salesforce.com')
  assert.throws(() => assertInstanceUrl('https://169.254.169.254'))
  assert.throws(() => assertInstanceUrl('https://salesforce.com.attacker.net'))
  assert.throws(() => assertInstanceUrl('http://acme.my.salesforce.com'))
})

test('record ids are validated and widened to 18 characters', () => {
  assert.equal(toRecordId18('a0D30000001n7Pi'), 'a0D30000001n7PiEAI')
  assert.equal(toRecordId18('a0D30000001n7PiEAI'), 'a0D30000001n7PiEAI')
  assert.throws(() => toRecordId18("001' OR Name != '"), /record id/)
  assert.throws(() => toRecordId18('short'))
})

test('PKCE challenge follows RFC 7636 and the authorize URL asks for S256', async () => {
  assert.equal(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  const u = new URL(authorizeUrl({ loginUrl: 'https://acme.my.salesforce.com', clientId: 'cid', redirectUri: 'https://x.supabase.co/functions/v1/salesforce/callback', state: 's', challenge: 'c' }))
  assert.equal(u.pathname, '/services/oauth2/authorize')
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(u.searchParams.get('scope'), 'api refresh_token')
  assert.equal(u.searchParams.get('response_type'), 'code')
})

test('token errors become actionable messages, and a foreign instance URL is refused', async () => {
  const deny: Fetch = async () => json(400, { error: 'invalid_grant', error_description: 'expired access/refresh token' })
  await assert.rejects(exchangeCode(deny, 'https://acme.my.salesforce.com', { clientId: 'a', clientSecret: 'b', redirectUri: 'r', code: 'c', verifier: 'v' }), /Connect Salesforce again/)
  const evil: Fetch = async () => json(200, { access_token: 't', refresh_token: 'r', instance_url: 'https://evil.example.com' })
  await assert.rejects(exchangeCode(evil, 'https://acme.my.salesforce.com', { clientId: 'a', clientSecret: 'b', redirectUri: 'r', code: 'c', verifier: 'v' }), /unexpected instance/)
  let form = ''
  const ok: Fetch = async (_url, init) => { form = String(init?.body); return json(200, { access_token: 't', refresh_token: 'r', instance_url: 'https://acme.my.salesforce.com' }) }
  const t = await exchangeCode(ok, 'https://acme.my.salesforce.com', { clientId: 'a', clientSecret: 'b', redirectUri: 'r', code: 'c', verifier: 'v' })
  assert.equal(t.refresh_token, 'r')
  assert.match(form, /code_verifier=v/)
  assert.match(form, /grant_type=authorization_code/)
})

test('an expired session is refreshed once and the call retried', async () => {
  const seen: string[] = []
  let refreshed = 0
  const f: Fetch = async (_url, init) => {
    const auth = new Headers(init?.headers).get('Authorization')
    seen.push(auth ?? '')
    return auth === 'Bearer fresh' ? json(200, { DailyApiRequests: { Max: 15000, Remaining: 14990 } }) : json(401, [{ errorCode: 'INVALID_SESSION_ID', message: 'Session expired' }])
  }
  const c = new SalesforceClient({ fetch: f, instanceUrl: 'https://acme.my.salesforce.com', apiVersion: '66.0', accessToken: 'stale', refresh: async () => { refreshed++; return 'fresh' } })
  const limits = await c.limits()
  assert.equal(limits.DailyApiRequests!.Remaining, 14990)
  assert.equal(refreshed, 1)
  assert.deepEqual(seen, ['Bearer stale', 'Bearer fresh'])

  const always401: Fetch = async () => json(401, [{ errorCode: 'INVALID_SESSION_ID', message: 'Session expired' }])
  const c2 = new SalesforceClient({ fetch: always401, instanceUrl: 'https://acme.my.salesforce.com', apiVersion: '66.0', accessToken: 'x', refresh: async () => 'y' })
  await assert.rejects(c2.limits(), (e: SalesforceError) => e.status === 401 && e.code === 'INVALID_SESSION_ID')
})

test('Salesforce error bodies are surfaced, and transient errors are marked retryable', async () => {
  const f: Fetch = async () => json(400, [{ errorCode: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'Phone must be 10 digits' }])
  const c = new SalesforceClient({ fetch: f, instanceUrl: 'https://acme.my.salesforce.com', apiVersion: '66.0', accessToken: 't', refresh: async () => 't' })
  await assert.rejects(c.update('Contact', 'a0D30000001n7Pi', { Phone: '1' }), (e: SalesforceError) => e.message === 'Phone must be 10 digits' && !e.transient)
  assert.equal(new SalesforceError('x', 503, 'HTTP_503').transient, true)
  assert.equal(new SalesforceError('x', 403, 'REQUEST_LIMIT_EXCEEDED').transient, true)
  assert.equal(new SalesforceError('x', 0, 'NETWORK').transient, true)
})

test('the newest API version is used', async () => {
  const f: Fetch = async () => json(200, [{ version: '58.0' }, { version: '66.0' }, { version: '9.0' }])
  const c = new SalesforceClient({ fetch: f, instanceUrl: 'https://acme.my.salesforce.com', apiVersion: '0.0', accessToken: 't', refresh: async () => 't' })
  assert.equal(await c.latestVersion(), '66.0')
})

test('search text is a parameter, never query syntax', async () => {
  let called = ''
  const f: Fetch = async (url) => {
    called = url
    return json(200, { searchRecords: [{ attributes: { type: 'Contact' }, Id: '003', Name: 'Jane' }, { attributes: { type: 'Opportunity' }, Id: '006' }] })
  }
  const c = new SalesforceClient({ fetch: f, instanceUrl: 'https://acme.my.salesforce.com', apiVersion: '66.0', accessToken: 't', refresh: async () => 't' })
  const r = await c.search("O'Brien } RETURNING User(Password)", [{ object: 'Contact', fields: ['Id', 'Name'] }], 20)
  const u = new URL(called)
  assert.equal(u.pathname, '/services/data/v66.0/parameterizedSearch/')
  assert.equal(u.searchParams.get('q'), "O'Brien } RETURNING User(Password)")
  assert.deepEqual(u.searchParams.getAll('sobject'), ['Contact'])
  assert.deepEqual(r, [{ Id: '003', Name: 'Jane', object: 'Contact' }], 'only the three supported objects come back')
})

test('describe results keep only usable fields; lists use known fields only', () => {
  assert.ok(!CONTACT.fields.some((f) => f.name === 'MailingAddress'), 'compound address fields are skipped')
  assert.deepEqual(CONTACT.fields.find((f) => f.name === 'LeadSource')?.picklist, ['Web'], 'inactive picklist values are dropped')
  assert.deepEqual(readFields(CONTACT, ['LeadSource']), ['Id', 'Name', 'LastName', 'Email', 'Phone', 'LastModifiedDate', 'LeadSource'])
  assert.equal(listSoql(CONTACT, ['Id', 'Name'], 500), 'SELECT Id, Name FROM Contact ORDER BY LastModifiedDate DESC LIMIT 200')
  assert.throws(() => listSoql(CONTACT, ['Id', 'Password__c'], 10), /Unknown field/)
  assert.throws(() => listSoql(CONTACT, ['Id FROM User --'], 10), /Unknown field/)
})

test('proposed changes must be allowlisted, updateable and valid', () => {
  const writable = ['Email', 'Phone', 'LeadSource', 'LastName', 'HasOptedOutOfEmail']
  assert.deepEqual(validateChanges(CONTACT, writable, { Email: ' jane@example.com ', Phone: '' }), { Email: 'jane@example.com', Phone: null })
  assert.throws(() => validateChanges(CONTACT, ['Email'], { Phone: '555' }), /not open for updates/)
  assert.throws(() => validateChanges(CONTACT, ['Name'], { Name: 'X' }), /not open for updates|cannot be updated/)
  assert.throws(() => validateChanges(CONTACT, writable, { Email: 'not-an-email' }), /email address/)
  assert.throws(() => validateChanges(CONTACT, writable, { LeadSource: 'Old' }), /allowed values/)
  assert.throws(() => validateChanges(CONTACT, writable, { LastName: '' }), /required/)
  assert.throws(() => validateChanges(CONTACT, writable, { LastName: 'x'.repeat(81) }), /80 characters/)
  assert.throws(() => validateChanges(CONTACT, writable, { HasOptedOutOfEmail: 'yes' }), /yes or no/)
  assert.throws(() => validateChanges(CONTACT, writable, {}), /Nothing to change/)
})

test('values compare the way Salesforce stores them', () => {
  assert.ok(sameValue(null, ''))
  assert.ok(sameValue(undefined, null))
  assert.ok(sameValue('2026-12-09T10:00:00.000+0000', '2026-12-09T10:00:00.000Z'))
  assert.ok(!sameValue('a', 'b'))
  assert.ok(!sameValue(1, '1'))
})
