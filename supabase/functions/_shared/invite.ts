// Pure request validation for the invite-user Edge Function. No Deno or
// Supabase imports, so it runs under Deno (the function) and Node (tests).

export const ORG_ROLES = [
  'owner',
  'admin',
  'attorney',
  'paralegal',
  'intake_specialist',
  'operations_manager',
  'it_admin',
  'member',
] as const
export type OrgRole = (typeof ORG_ROLES)[number]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Deliberately conservative: one @, a dot in the domain, no spaces.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export type InviteRequest = {
  action: 'invite'
  organizationId: string
  email: string
  role: OrgRole
  departmentId: string | null
  fullName: string | null
  redirectTo: string | null
}

export type ResendRequest = {
  action: 'resend'
  organizationId: string
  userId: string
  redirectTo: string | null
}

export type ParsedRequest = InviteRequest | ResendRequest

export class RequestError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function optionalString(body: Record<string, unknown>, key: string, max: number): string | null {
  const v = body[key]
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'string') throw new RequestError(400, `${key} must be a string`)
  const t = v.trim()
  if (t.length > max) throw new RequestError(400, `${key} is too long`)
  return t || null
}

function requiredUuid(body: Record<string, unknown>, key: string): string {
  const v = body[key]
  if (typeof v !== 'string' || !UUID.test(v)) throw new RequestError(400, `${key} must be a UUID`)
  return v.toLowerCase()
}

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') throw new RequestError(400, 'email is required')
  const email = raw.trim().toLowerCase()
  if (email.length > 254 || !EMAIL.test(email)) throw new RequestError(400, 'Enter a valid email address')
  return email
}

export function parseRequest(body: unknown): ParsedRequest {
  if (!isRecord(body)) throw new RequestError(400, 'Request body must be a JSON object')
  const action = body.action ?? 'invite'
  const organizationId = requiredUuid(body, 'organizationId')
  const redirectTo = optionalString(body, 'redirectTo', 500)

  if (action === 'resend') {
    return { action, organizationId, userId: requiredUuid(body, 'userId'), redirectTo }
  }
  if (action !== 'invite') throw new RequestError(400, 'Unknown action')

  const role = body.role
  if (typeof role !== 'string' || !(ORG_ROLES as readonly string[]).includes(role)) {
    throw new RequestError(400, 'role is not a valid organization role')
  }
  const departmentId = body.departmentId == null || body.departmentId === '' ? null : requiredUuid(body, 'departmentId')

  return {
    action,
    organizationId,
    email: normalizeEmail(body.email),
    role: role as OrgRole,
    departmentId,
    fullName: optionalString(body, 'fullName', 200),
    redirectTo,
  }
}

// Only owners may hand out the owner role; owners and admins may invite.
export function canInvite(callerRole: string | null | undefined, callerStatus: string | null | undefined, role: OrgRole): boolean {
  if (callerStatus !== 'active') return false
  if (callerRole === 'owner') return true
  return callerRole === 'admin' && role !== 'owner'
}

export function parseOrigins(raw: string | undefined | null): string[] {
  const list = (raw ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean)
  return list.length ? list : ['http://localhost:5199', 'http://localhost:5173']
}

// The email link must land on our own confirm page. Anything else (another
// host, a lookalike origin, javascript:) falls back to the first allowed origin.
export function resolveRedirect(requested: string | null, allowedOrigins: string[]): string {
  const fallback = `${allowedOrigins[0]}/auth/confirm`
  if (!requested) return fallback
  let url: URL
  try {
    url = new URL(requested)
  } catch {
    return fallback
  }
  if (!allowedOrigins.includes(url.origin)) return fallback
  return `${url.origin}/auth/confirm`
}

// Postgres / PostgREST errors from the membership insert, as the admin sees them.
export function membershipErrorMessage(err: { code?: string; message?: string } | null | undefined): { status: number; message: string } {
  const code = err?.code ?? ''
  const msg = err?.message ?? ''
  if (code === '23505') return { status: 409, message: 'This person already has a membership in this organization' }
  if (code === '23503') return { status: 400, message: 'The department or organization no longer exists' }
  if (code === '42501' || /row-level security|permission denied|not allowed/i.test(msg)) {
    return { status: 403, message: 'You are not allowed to invite members with that role' }
  }
  return { status: 400, message: msg || 'The invitation could not be saved' }
}
