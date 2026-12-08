// API authentication for the local Express server.
//
// When Supabase is configured (frontend/.env.local), every /api/backend call
// must carry the caller's Supabase access token. The token is verified with
// the Auth server, and the caller must hold an active membership in an active
// organization, with an active profile. The check runs as the caller (their
// token, the publishable key), so RLS decides what they can read; no secret
// key is used or needed here.
//
// When Supabase is not configured the server stays in local demo mode and
// requests run as the fictional demo user, exactly as before.
import path from 'node:path'
import { loadEnv } from 'vite'
import { createClient } from '@supabase/supabase-js'

export type ApiUser = {
  id: string | null
  email: string
  fullName: string
  role: string | null
  organizationId: string | null
  isAdmin: boolean
}

export const DEMO_USER: ApiUser = {
  id: null,
  email: 'sarah.knight@knightlaw.demo',
  fullName: 'Sarah Knight',
  role: 'admin',
  organizationId: null,
  isAdmin: true,
}

type AuthResult = { ok: true; user: ApiUser } | { ok: false; status: 401 | 403 | 503; error: string }

const env = loadEnv(process.env.NODE_ENV === 'production' ? 'production' : 'development', path.resolve(process.cwd(), 'frontend'), 'VITE_SUPABASE_')
const url = env.VITE_SUPABASE_URL?.trim()
const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

export const supabaseAuthEnabled = Boolean(url && publishableKey)

const CACHE_MS = 60_000
const cache = new Map<string, { at: number; result: AuthResult }>()

function remember(token: string, result: AuthResult): AuthResult {
  // Only successful checks are cached; failures are re-checked every time.
  if (result.ok) {
    if (cache.size > 500) {
      const now = Date.now()
      for (const [k, v] of cache) if (now - v.at > CACHE_MS) cache.delete(k)
    }
    cache.set(token, { at: Date.now(), result })
  }
  return result
}

export async function authenticate(authorization: string | undefined): Promise<AuthResult> {
  if (!supabaseAuthEnabled) return { ok: true, user: DEMO_USER }

  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  if (!token) return { ok: false, status: 401, error: 'Sign in to continue' }

  const hit = cache.get(token)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result

  const sb = createClient(url!, publishableKey!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })

  const { data: userData, error: userError } = await sb.auth.getUser(token)
  if (userError || !userData?.user) return { ok: false, status: 401, error: 'Your session has expired. Sign in again.' }
  const uid = userData.user.id

  const [{ data: profile }, { data: memberships, error: memberError }] = await Promise.all([
    sb.from('profiles').select('email, full_name, status').eq('id', uid).maybeSingle(),
    sb.from('organization_members')
      .select('role, organization_id, organization:organizations(status)')
      .eq('user_id', uid)
      .eq('status', 'active'),
  ])
  if (memberError) return { ok: false, status: 503, error: 'Could not verify your workspace access' }

  const active = (memberships ?? []).find((m) => (m.organization as unknown as { status?: string } | null)?.status === 'active')
  if (!profile || profile.status !== 'active' || !active) {
    return { ok: false, status: 403, error: 'Your account has no active workspace access' }
  }

  return remember(token, {
    ok: true,
    user: {
      id: uid,
      email: profile.email ?? userData.user.email ?? '',
      fullName: profile.full_name || profile.email || 'Workspace user',
      role: active.role,
      organizationId: active.organization_id,
      isAdmin: active.role === 'owner' || active.role === 'admin',
    },
  })
}
