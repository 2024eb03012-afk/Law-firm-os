// Authentication state for the whole app.
//
// * Restores the session on load and follows sign-in, sign-out, token refresh
//   and password-recovery events.
// * Loads the signed-in user's profile, memberships and super-admin flag from
//   the database (never from user-editable auth metadata).
// * When Supabase is not configured, status is 'disabled' and the app keeps
//   running in local demo mode exactly as before; nothing is gated.
//
// Route protection here is a convenience for the UI. Real enforcement is RLS
// in the database and the JWT check in the API server.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import type { Session, User } from '@supabase/supabase-js'
import {
  authService, organizationService, profileService, type MembershipWithOrganization, type ServiceResult,
} from '../services/supabase.service'
import type { Organization, Profile } from '../types/database.types'
import { clearBackendCache } from '../hooks/useBackendHook'
import { setDataOrganization } from '../lib/live'

export type AuthStatus = 'disabled' | 'loading' | 'signed_out' | 'signed_in'

type AuthContextValue = {
  status: AuthStatus
  session: Session | null
  user: User | null
  profile: Profile | null
  memberships: MembershipWithOrganization[]
  /** Pending invitations (status 'invited') with the inviting organization. */
  invitations: MembershipWithOrganization[]
  activeOrganization: Organization | null
  /** The caller's active membership in the active organization. */
  activeMembership: MembershipWithOrganization | null
  /** Owner or admin of the active organization. */
  isOrgAdmin: boolean
  /** Signed in, profile active and at least one active membership. */
  hasWorkspaceAccess: boolean
  isSuperAdmin: boolean
  /** True after the user opened a password-reset link; show a new-password form. */
  passwordRecovery: boolean
  error: string | null
  setActiveOrganization: (organizationId: string) => void
  signIn: (email: string, password: string) => Promise<ServiceResult<Session>>
  signOut: () => Promise<ServiceResult<true>>
  sendPasswordReset: (email: string) => Promise<ServiceResult<true>>
  updatePassword: (password: string) => Promise<ServiceResult<true>>
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)
const ACTIVE_ORG_KEY = 'knight.activeOrganizationId'

export function AuthProvider({ children }: { children: ReactNode }) {
  const configured = authService.isConfigured()
  const [status, setStatus] = useState<AuthStatus>(configured ? 'loading' : 'disabled')
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [memberships, setMemberships] = useState<MembershipWithOrganization[]>([])
  const [isSuperAdmin, setIsSuperAdmin] = useState(false)
  const [passwordRecovery, setPasswordRecovery] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeOrgId, setActiveOrgId] = useState<string | null>(() => {
    try { return localStorage.getItem(ACTIVE_ORG_KEY) } catch { return null }
  })
  const loadedFor = useRef<string | null>(null)

  const clearUserData = useCallback(() => {
    loadedFor.current = null
    setProfile(null)
    setMemberships([])
    setIsSuperAdmin(false)
  }, [])

  const loadUserData = useCallback(async (userId: string) => {
    loadedFor.current = userId
    const [p, m, s] = await Promise.all([
      profileService.getMyProfile(userId),
      organizationService.listMyMemberships(userId),
      profileService.isSuperAdmin(userId),
    ])
    if (loadedFor.current !== userId) return // signed out or switched meanwhile
    setProfile(p.data ?? null)
    setMemberships(m.data ?? [])
    setIsSuperAdmin(Boolean(s.data))
    setError(p.error ?? m.error ?? s.error ?? null)
  }, [])

  const applySession = useCallback(async (next: Session | null) => {
    setSession(next)
    if (next?.user) {
      // Stay in 'loading' until profile and memberships are known, so guards
      // never decide on half-loaded state.
      if (loadedFor.current !== next.user.id) {
        setStatus('loading')
        await loadUserData(next.user.id)
      }
      setStatus('signed_in')
    } else {
      clearBackendCache()
      clearUserData()
      setStatus('signed_out')
    }
  }, [clearUserData, loadUserData])

  useEffect(() => {
    if (!configured) return
    let cancelled = false

    // Session restoration: cached session first, then verify with the server.
    authService.getSession().then(async (res) => {
      if (cancelled) return
      if (res.error) setError(res.error)
      if (res.data) {
        const verified = await authService.getUser()
        if (cancelled) return
        await applySession(verified.data ? res.data : null)
      } else {
        await applySession(null)
      }
    })

    const unsubscribe = authService.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true)
      if (event === 'SIGNED_OUT') setPasswordRecovery(false)
      // Defer: supabase-js warns against awaiting other calls inside this callback.
      setTimeout(() => { if (!cancelled) void applySession(next) }, 0)
    })

    return () => { cancelled = true; unsubscribe() }
  }, [configured, applySession])

  const activeMemberships = useMemo(() => memberships.filter((m) => m.status === 'active' && m.organization), [memberships])

  const invitations = useMemo(() => memberships.filter((m) => m.status === 'invited' && m.organization), [memberships])

  const activeMembership = useMemo(
    () => activeMemberships.find((m) => m.organization_id === activeOrgId) ?? activeMemberships[0] ?? null,
    [activeMemberships, activeOrgId],
  )
  const activeOrganization = activeMembership?.organization ?? null
  // Data services scope every query to this organization (RLS still applies).
  setDataOrganization(activeOrganization?.id ?? null)
  const isOrgAdmin = activeMembership?.role === 'owner' || activeMembership?.role === 'admin'
  const hasWorkspaceAccess = profile?.status === 'active' && activeMemberships.length > 0

  const setActiveOrganization = useCallback((organizationId: string) => {
    setActiveOrgId(organizationId)
    try { localStorage.setItem(ACTIVE_ORG_KEY, organizationId) } catch { /* private mode */ }
  }, [])

  const signOut = useCallback(async () => {
    const res = await authService.signOut()
    try { localStorage.removeItem(ACTIVE_ORG_KEY) } catch { /* ignore */ }
    clearUserData()
    clearBackendCache()
    return res
  }, [clearUserData])

  const updatePassword = useCallback(async (password: string) => {
    const res = await authService.updatePassword(password)
    if (!res.error) setPasswordRecovery(false)
    return res
  }, [])

  const refresh = useCallback(async () => {
    if (session?.user) await loadUserData(session.user.id)
  }, [session, loadUserData])

  const value = useMemo<AuthContextValue>(() => ({
    status,
    session,
    user: session?.user ?? null,
    profile,
    memberships,
    invitations,
    activeOrganization,
    activeMembership,
    isOrgAdmin,
    hasWorkspaceAccess,
    isSuperAdmin,
    passwordRecovery,
    error,
    setActiveOrganization,
    signIn: authService.signInWithPassword,
    signOut,
    sendPasswordReset: (email: string) => authService.sendPasswordReset(email),
    updatePassword,
    refresh,
  }), [status, session, profile, memberships, invitations, activeOrganization, activeMembership, isOrgAdmin, hasWorkspaceAccess, isSuperAdmin, passwordRecovery, error, setActiveOrganization, signOut, updatePassword, refresh])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}

/**
 * Route guard for the workspace. In demo mode (Supabase not configured) it
 * renders children unchanged. Otherwise: signed out goes to the login page,
 * a pending password reset goes to the new-password form, and a signed-in
 * user without an active membership goes to the welcome page (pending
 * invitations or "no access"). Data access is still enforced by RLS and the
 * API server; this only decides which screen to show.
 */
export function RequireAuth({ children, loginPath = '/login', fallback = null }: { children: ReactNode; loginPath?: string; fallback?: ReactNode }) {
  const { status, passwordRecovery, hasWorkspaceAccess } = useAuth()
  const location = useLocation()
  if (status === 'disabled') return <>{children}</>
  if (status === 'loading') return <>{fallback}</>
  if (status === 'signed_out') return <Navigate to={loginPath} replace state={{ from: location }} />
  if (passwordRecovery) return <Navigate to="/reset-password" replace />
  if (!hasWorkspaceAccess) return <Navigate to="/welcome" replace />
  return <>{children}</>
}
