// Run with: node --test supabase/functions/_shared/invite.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRequest, canInvite, resolveRedirect, parseOrigins, membershipErrorMessage, RequestError, normalizeEmail } from './invite.ts'

const ORG = '11111111-1111-4111-8111-111111111111'
const DEPT = '22222222-2222-4222-8222-222222222222'

test('parses a valid invite and normalizes the email', () => {
  const r = parseRequest({ organizationId: ORG, email: '  Jane.Doe@Example.COM ', role: 'paralegal', departmentId: DEPT, fullName: ' Jane Doe ' })
  assert.equal(r.action, 'invite')
  if (r.action !== 'invite') return
  assert.equal(r.email, 'jane.doe@example.com')
  assert.equal(r.departmentId, DEPT)
  assert.equal(r.fullName, 'Jane Doe')
  assert.equal(r.redirectTo, null)
})

test('rejects bad input', () => {
  const bad = [
    null,
    [],
    { organizationId: 'nope', email: 'a@b.co', role: 'member' },
    { organizationId: ORG, email: 'not-an-email', role: 'member' },
    { organizationId: ORG, email: 'a@b.co', role: 'superuser' },
    { organizationId: ORG, email: 'a@b.co', role: 'member', departmentId: 'x' },
    { organizationId: ORG, email: 'a@b.co', role: 'member', fullName: 42 },
    { organizationId: ORG, action: 'delete' },
    { organizationId: ORG, action: 'resend' },
  ]
  for (const b of bad) assert.throws(() => parseRequest(b), RequestError, JSON.stringify(b))
  assert.throws(() => normalizeEmail('a'.repeat(250) + '@b.co'), RequestError)
})

test('parses resend', () => {
  const r = parseRequest({ action: 'resend', organizationId: ORG, userId: DEPT })
  assert.deepEqual(r, { action: 'resend', organizationId: ORG, userId: DEPT, redirectTo: null })
})

test('only active owners and admins invite; only owners grant owner', () => {
  assert.equal(canInvite('owner', 'active', 'owner'), true)
  assert.equal(canInvite('admin', 'active', 'attorney'), true)
  assert.equal(canInvite('admin', 'active', 'owner'), false)
  assert.equal(canInvite('admin', 'suspended', 'member'), false)
  assert.equal(canInvite('owner', 'invited', 'member'), false)
  assert.equal(canInvite('attorney', 'active', 'member'), false)
  assert.equal(canInvite('it_admin', 'active', 'member'), false)
  assert.equal(canInvite(null, null, 'member'), false)
})

test('redirects only to allowed origins and always to /auth/confirm', () => {
  const allowed = parseOrigins('http://localhost:5199/, https://app.knight.law')
  assert.deepEqual(allowed, ['http://localhost:5199', 'https://app.knight.law'])
  assert.equal(resolveRedirect('https://app.knight.law/anything?x=1', allowed), 'https://app.knight.law/auth/confirm')
  assert.equal(resolveRedirect('https://evil.example/auth/confirm', allowed), 'http://localhost:5199/auth/confirm')
  assert.equal(resolveRedirect('https://app.knight.law.evil.example/', allowed), 'http://localhost:5199/auth/confirm')
  assert.equal(resolveRedirect('javascript:alert(1)', allowed), 'http://localhost:5199/auth/confirm')
  assert.equal(resolveRedirect(null, allowed), 'http://localhost:5199/auth/confirm')
  assert.deepEqual(parseOrigins(''), ['http://localhost:5199', 'http://localhost:5173'])
})

test('maps membership insert errors', () => {
  assert.equal(membershipErrorMessage({ code: '23505' }).status, 409)
  assert.equal(membershipErrorMessage({ code: '42501', message: 'new row violates row-level security policy' }).status, 403)
  assert.equal(membershipErrorMessage({ code: '23503' }).status, 400)
})
