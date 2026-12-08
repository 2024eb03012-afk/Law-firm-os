// invite-user: owners and admins invite someone into their organization, or
// resend a pending invitation.
//
// Security model
// - The gateway's JWT check is off (config: verify_jwt = false) because the
//   project uses the new API keys; the caller's token is verified here with
//   auth.getUser(), which also rejects signed-out sessions.
// - Authorization runs as the caller: their own membership row decides
//   whether they may invite, and the membership itself is inserted with the
//   caller's client, so RLS and the guard_membership_change trigger still
//   apply (status forced to 'invited', invited_by = caller, owner role only by
//   owners). The secret key is used only for Auth admin calls that have no
//   user-level equivalent (create/invite the auth user, look up by email) and
//   never leaves this function.
// - Email links can only point at an allow-listed origin (INVITE_REDIRECT_ORIGINS).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0'
import {
  RequestError,
  canInvite,
  membershipErrorMessage,
  parseOrigins,
  parseRequest,
  resolveRedirect,
  type InviteRequest,
  type ResendRequest,
} from '../_shared/invite.ts'

const allowedOrigins = parseOrigins(Deno.env.get('INVITE_REDIRECT_ORIGINS'))

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  })
}

function key(jsonEnv: string, legacyEnv: string): string | undefined {
  const raw = Deno.env.get(jsonEnv)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>
      if (parsed.default) return parsed.default
    } catch {
      // fall through to the legacy variable
    }
  }
  return Deno.env.get(legacyEnv) ?? undefined
}

type Caller = { id: string; client: SupabaseClient }

async function callerMembership(caller: Caller, organizationId: string) {
  const { data, error } = await caller.client
    .from('organization_members')
    .select('role, status')
    .eq('organization_id', organizationId)
    .eq('user_id', caller.id)
    .maybeSingle()
  if (error) throw new RequestError(500, 'Could not check your access')
  return data as { role: string; status: string } | null
}

async function findUserIdByEmail(admin: SupabaseClient, email: string): Promise<string | null> {
  const { data, error } = await admin.from('profiles').select('id').eq('email', email).maybeSingle()
  if (error) throw new RequestError(500, 'Could not look up the account')
  return (data as { id: string } | null)?.id ?? null
}

function inviteErrorMessage(message: string): RequestError {
  if (/rate limit/i.test(message)) {
    return new RequestError(429, 'The email sending limit was reached. Configure custom SMTP or try again later.')
  }
  if (/smtp|sending|email address not authorized|not authorized/i.test(message)) {
    return new RequestError(502, 'The invitation email could not be sent. Custom SMTP is pending configuration.')
  }
  return new RequestError(400, message || 'The invitation could not be created')
}

async function invite(req: InviteRequest, caller: Caller, admin: SupabaseClient) {
  const mine = await callerMembership(caller, req.organizationId)
  if (!canInvite(mine?.role, mine?.status, req.role)) {
    throw new RequestError(403, req.role === 'owner' ? 'Only owners can invite another owner' : 'Only active owners and admins can invite members')
  }

  if (req.departmentId) {
    const { data } = await caller.client
      .from('departments')
      .select('id')
      .eq('id', req.departmentId)
      .eq('organization_id', req.organizationId)
      .maybeSingle()
    if (!data) throw new RequestError(400, 'That department does not belong to this organization')
  }

  let userId = await findUserIdByEmail(admin, req.email)
  let created = false

  if (userId) {
    const { data: existing } = await admin
      .from('organization_members')
      .select('status')
      .eq('organization_id', req.organizationId)
      .eq('user_id', userId)
      .maybeSingle()
    if (existing) {
      throw new RequestError(409, `This person already has a ${(existing as { status: string }).status} membership here`)
    }
  } else {
    const { data, error } = await admin.auth.admin.inviteUserByEmail(req.email, {
      redirectTo: resolveRedirect(req.redirectTo, allowedOrigins),
      data: req.fullName ? { full_name: req.fullName } : undefined,
    })
    if (error || !data?.user) {
      // A race with another invite for the same address: use that account.
      if (error && /already been registered|already exists/i.test(error.message)) {
        userId = await findUserIdByEmail(admin, req.email)
      }
      if (!userId) throw inviteErrorMessage(error?.message ?? '')
    } else {
      userId = data.user.id
      created = true
    }
  }

  const { data: membership, error: insertError } = await caller.client
    .from('organization_members')
    .insert({
      organization_id: req.organizationId,
      user_id: userId,
      role: req.role,
      department_id: req.departmentId,
    })
    .select('id, status')
    .single()

  if (insertError || !membership) {
    if (created) await admin.auth.admin.deleteUser(userId!)
    const mapped = membershipErrorMessage(insertError)
    throw new RequestError(mapped.status, mapped.message)
  }

  return {
    membershipId: (membership as { id: string }).id,
    userId,
    status: (membership as { status: string }).status,
    emailSent: created,
    existingAccount: !created,
  }
}

async function resend(req: ResendRequest, caller: Caller, admin: SupabaseClient) {
  const mine = await callerMembership(caller, req.organizationId)
  if (!canInvite(mine?.role, mine?.status, 'member')) {
    throw new RequestError(403, 'Only active owners and admins can resend invitations')
  }
  const { data: target } = await caller.client
    .from('organization_members')
    .select('status, role')
    .eq('organization_id', req.organizationId)
    .eq('user_id', req.userId)
    .maybeSingle()
  if (!target) throw new RequestError(404, 'No membership for that person in this organization')
  if ((target as { status: string }).status !== 'invited') throw new RequestError(409, 'This person has already accepted')
  if ((target as { role: string }).role === 'owner' && mine?.role !== 'owner') {
    throw new RequestError(403, 'Only owners can resend an owner invitation')
  }

  const { data: account, error } = await admin.auth.admin.getUserById(req.userId)
  if (error || !account?.user?.email) throw new RequestError(404, 'The invited account no longer exists')

  // Someone who already set up an account sees the invitation when they sign in.
  if (account.user.email_confirmed_at || account.user.last_sign_in_at) {
    return { emailSent: false, existingAccount: true }
  }
  const { error: sendError } = await admin.auth.admin.inviteUserByEmail(account.user.email, {
    redirectTo: resolveRedirect(req.redirectTo, allowedOrigins),
  })
  if (sendError) throw inviteErrorMessage(sendError.message)
  return { emailSent: true, existingAccount: false }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(request) })
  if (request.method !== 'POST') return json(request, 405, { error: 'Method not allowed' })

  try {
    const url = Deno.env.get('SUPABASE_URL')
    const publishable = key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
    const secret = key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
    if (!url || !publishable || !secret) throw new RequestError(500, 'Invitations are pending configuration')

    const authHeader = request.headers.get('Authorization') ?? ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    if (!token) throw new RequestError(401, 'Sign in to invite members')

    const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
    const callerClient = createClient(url, publishable, { ...options, global: { headers: { Authorization: `Bearer ${token}` } } })
    const { data: userData, error: userError } = await callerClient.auth.getUser(token)
    if (userError || !userData?.user) throw new RequestError(401, 'Your session has expired. Sign in again.')

    let body: unknown
    try {
      body = await request.json()
    } catch {
      throw new RequestError(400, 'Request body must be JSON')
    }
    const parsed = parseRequest(body)
    const caller = { id: userData.user.id, client: callerClient }
    const admin = createClient(url, secret, options)

    const result = parsed.action === 'resend' ? await resend(parsed, caller, admin) : await invite(parsed, caller, admin)
    return json(request, 200, result)
  } catch (err) {
    if (err instanceof RequestError) return json(request, err.status, { error: err.message })
    console.error('invite-user failed', err instanceof Error ? err.message : 'unknown error')
    return json(request, 500, { error: 'The invitation could not be processed' })
  }
})
