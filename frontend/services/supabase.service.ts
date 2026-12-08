// All Supabase access for the app goes through here, so components never
// build queries themselves. Every function returns { data, error } and never
// throws for expected failures (not configured, not signed in, denied by RLS).
//
// Security lives in the database (RLS + storage policies), not here: these
// functions are conveniences, and a caller who skips them gains nothing.
import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type {
  ActivityLog, Case, CaseMember, CaseMemberRole, Json, Organization, OrganizationMember,
  OrgRole, Profile, TablesInsert, TablesUpdate,
} from '../types/database.types'

export type ServiceResult<T> = { data: T; error: null } | { data: null; error: string }

const NOT_CONFIGURED = 'Supabase is not configured for this environment'
const ok = <T>(data: T): ServiceResult<T> => ({ data, error: null })
const fail = <T>(error: unknown): ServiceResult<T> => ({
  data: null,
  error: error instanceof Error ? error.message : typeof error === 'object' && error && 'message' in error ? String((error as { message: unknown }).message) : String(error),
})

function client() {
  return supabase
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
export const authService = {
  isConfigured: () => supabase !== null,

  async getSession(): Promise<ServiceResult<Session | null>> {
    const sb = client()
    if (!sb) return ok(null)
    const { data, error } = await sb.auth.getSession()
    return error ? fail(error) : ok(data.session)
  },

  /** Verified with the Auth server, unlike the cached session. */
  async getUser(): Promise<ServiceResult<User | null>> {
    const sb = client()
    if (!sb) return ok(null)
    const { data, error } = await sb.auth.getUser()
    if (error && error.name === 'AuthSessionMissingError') return ok(null)
    return error ? fail(error) : ok(data.user)
  },

  /** Current access token (refreshed by supabase-js when needed), or null. */
  async getAccessToken(): Promise<string | null> {
    const sb = client()
    if (!sb) return null
    const { data } = await sb.auth.getSession()
    return data.session?.access_token ?? null
  },

  /**
   * Finish an email link (invite, password recovery, magic link) on the
   * /auth/confirm page. Handles all three shapes Supabase can send:
   * ?token_hash=&type= (recommended email template), ?code= (PKCE, exchanged
   * automatically by the client on load) and #access_token= (default
   * templates using the implicit flow).
   */
  async completeEmailLink(url: URL): Promise<ServiceResult<{ type: string | null }>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const query = url.searchParams
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''))
    const linkError = query.get('error_description') ?? hash.get('error_description')
    if (linkError) return fail(linkError.replace(/\+/g, ' '))

    const tokenHash = query.get('token_hash')
    const type = query.get('type') ?? hash.get('type')
    if (tokenHash && type) {
      const allowed = ['invite', 'recovery', 'magiclink', 'signup', 'email', 'email_change'] as const
      if (!(allowed as readonly string[]).includes(type)) return fail('This link is not valid')
      const { error } = await sb.auth.verifyOtp({ token_hash: tokenHash, type: type as (typeof allowed)[number] })
      return error ? fail(error) : ok({ type })
    }
    const accessToken = hash.get('access_token')
    const refreshToken = hash.get('refresh_token')
    if (accessToken && refreshToken) {
      const { error } = await sb.auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
      return error ? fail(error) : ok({ type })
    }
    // ?code=: the client exchanged it while initializing; getSession waits for that.
    const { data, error } = await sb.auth.getSession()
    if (error) return fail(error)
    return data.session ? ok({ type }) : fail('This link is invalid or has expired')
  },

  onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void): () => void {
    const sb = client()
    if (!sb) return () => {}
    const { data } = sb.auth.onAuthStateChange(callback)
    return () => data.subscription.unsubscribe()
  },

  async signInWithPassword(email: string, password: string): Promise<ServiceResult<Session>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password })
    return error ? fail(error) : ok(data.session)
  },

  async signOut(): Promise<ServiceResult<true>> {
    const sb = client()
    if (!sb) return ok(true)
    const { error } = await sb.auth.signOut()
    return error ? fail(error) : ok(true)
  },

  /** Sends a reset email. The link returns to `redirectPath`, where the
   *  session is restored from the URL and updatePassword() can be called. */
  async sendPasswordReset(email: string, redirectPath = '/auth/confirm'): Promise<ServiceResult<true>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { error } = await sb.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}${redirectPath}`,
    })
    // Same answer whether or not the address exists, to avoid account probing.
    return error && error.status !== 400 ? fail(error) : ok(true)
  },

  async updatePassword(newPassword: string): Promise<ServiceResult<true>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { error } = await sb.auth.updateUser({ password: newPassword })
    return error ? fail(error) : ok(true)
  },
}

// ---------------------------------------------------------------------------
// Profiles and platform role
// ---------------------------------------------------------------------------
export const profileService = {
  async getMyProfile(userId: string): Promise<ServiceResult<Profile | null>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.from('profiles').select('*').eq('id', userId).maybeSingle()
    return error ? fail(error) : ok(data)
  },

  async updateMyProfile(userId: string, changes: TablesUpdate<'profiles'>): Promise<ServiceResult<Profile>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.from('profiles').update(changes).eq('id', userId).select('*').single()
    return error ? fail(error) : ok(data)
  },

  /** True only if the database says so; RLS lets a user see only their own row. */
  async isSuperAdmin(userId: string): Promise<ServiceResult<boolean>> {
    const sb = client()
    if (!sb) return ok(false)
    const { data, error } = await sb.from('super_admins').select('user_id').eq('user_id', userId).maybeSingle()
    return error ? fail(error) : ok(Boolean(data))
  },
}

// ---------------------------------------------------------------------------
// Organizations and membership
// ---------------------------------------------------------------------------
export type MembershipWithOrganization = OrganizationMember & { organization: Organization | null }

export const organizationService = {
  /** The caller's memberships (active and invited) with their organizations. */
  async listMyMemberships(userId: string): Promise<ServiceResult<MembershipWithOrganization[]>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb
      .from('organization_members')
      .select('*, organization:organizations(*)')
      .eq('user_id', userId)
      .neq('status', 'suspended')
      .order('created_at', { ascending: true })
    return error ? fail(error) : ok((data ?? []) as unknown as MembershipWithOrganization[])
  },

  async listMembers(organizationId: string): Promise<ServiceResult<(OrganizationMember & { profile: Profile | null })[]>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb
      .from('organization_members')
      .select('*, profile:profiles!organization_members_user_id_fkey(*)')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: true })
    return error ? fail(error) : ok((data ?? []) as unknown as (OrganizationMember & { profile: Profile | null })[])
  },

  /** Admins invite an existing user; the membership starts as 'invited'. */
  async inviteMember(organizationId: string, userId: string, role: OrgRole): Promise<ServiceResult<OrganizationMember>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb
      .from('organization_members')
      .insert({ organization_id: organizationId, user_id: userId, role })
      .select('*')
      .single()
    return error ? fail(error) : ok(data)
  },

  async acceptInvitation(organizationId: string): Promise<ServiceResult<OrganizationMember>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.rpc('accept_invitation', { org: organizationId })
    return error ? fail(error) : ok(data as OrganizationMember)
  },
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------
export type CaseFilters = { status?: Case['status']; priority?: Case['priority']; search?: string; limit?: number }

export const caseService = {
  /** Only cases the caller is authorized for come back; RLS filters the rest. */
  async listCases(organizationId: string, filters: CaseFilters = {}): Promise<ServiceResult<Case[]>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    let q = sb.from('cases').select('*').eq('organization_id', organizationId)
    if (filters.status) q = q.eq('status', filters.status)
    if (filters.priority) q = q.eq('priority', filters.priority)
    if (filters.search?.trim()) {
      // strip characters with meaning in PostgREST filter syntax
      const term = filters.search.trim().replace(/[%,()*\\]/g, ' ')
      q = q.or(`case_number.ilike.%${term}%,client_name.ilike.%${term}%,title.ilike.%${term}%`)
    }
    const { data, error } = await q.order('updated_at', { ascending: false }).limit(filters.limit ?? 200)
    return error ? fail(error) : ok(data ?? [])
  },

  async getCase(caseId: string): Promise<ServiceResult<Case | null>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.from('cases').select('*').eq('id', caseId).maybeSingle()
    return error ? fail(error) : ok(data)
  },

  async createCase(input: TablesInsert<'cases'>): Promise<ServiceResult<Case>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.from('cases').insert(input).select('*').single()
    return error ? fail(error) : ok(data)
  },

  async updateCase(caseId: string, changes: TablesUpdate<'cases'>): Promise<ServiceResult<Case>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.from('cases').update(changes).eq('id', caseId).select('*').single()
    return error ? fail(error) : ok(data)
  },

  async deleteCase(caseId: string): Promise<ServiceResult<true>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { error, count } = await sb.from('cases').delete({ count: 'exact' }).eq('id', caseId)
    if (error) return fail(error)
    return count ? ok(true) : fail('Case not found or you are not allowed to delete it')
  },

  async listCaseMembers(caseId: string): Promise<ServiceResult<CaseMember[]>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.from('case_members').select('*').eq('case_id', caseId)
    return error ? fail(error) : ok(data ?? [])
  },

  /** organizationId is the case's organization; the database overwrites it from the case anyway, so it cannot be spoofed. */
  async addCaseMember(organizationId: string, caseId: string, userId: string, role: CaseMemberRole): Promise<ServiceResult<CaseMember>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.from('case_members')
      .insert({ organization_id: organizationId, case_id: caseId, user_id: userId, role }).select('*').single()
    return error ? fail(error) : ok(data)
  },

  async removeCaseMember(caseId: string, userId: string): Promise<ServiceResult<true>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { error } = await sb.from('case_members').delete().eq('case_id', caseId).eq('user_id', userId)
    return error ? fail(error) : ok(true)
  },
}

// ---------------------------------------------------------------------------
// Activity log (append-only; actor is set by the database)
// ---------------------------------------------------------------------------
export const activityService = {
  async log(entry: { organizationId: string; action: string; caseId?: string | null; entityType?: string; entityId?: string; details?: Json }): Promise<ServiceResult<true>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { error } = await sb.from('activity_logs').insert({
      organization_id: entry.organizationId,
      case_id: entry.caseId ?? null,
      action: entry.action,
      entity_type: entry.entityType ?? null,
      entity_id: entry.entityId ?? null,
      details: entry.details ?? {},
    })
    return error ? fail(error) : ok(true)
  },

  async listForCase(caseId: string, limit = 50): Promise<ServiceResult<ActivityLog[]>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.from('activity_logs').select('*').eq('case_id', caseId).order('created_at', { ascending: false }).limit(limit)
    return error ? fail(error) : ok(data ?? [])
  },
}

// ---------------------------------------------------------------------------
// Legal documents (private bucket; path = {organization_id}/{case_id}/{file})
// ---------------------------------------------------------------------------
export const LEGAL_DOCUMENTS_BUCKET = 'legal-documents'
const SIGNED_URL_SECONDS = 60

function safeFileName(name: string): string {
  const base = name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').replace(/^\.+/, '')
  return (base || 'document').slice(0, 120)
}

export function legalDocumentPath(organizationId: string, caseId: string, fileName: string): string {
  return `${organizationId}/${caseId}/${crypto.randomUUID()}-${safeFileName(fileName)}`
}

export const documentStorageService = {
  async upload(organizationId: string, caseId: string, file: File): Promise<ServiceResult<{ path: string }>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const path = legalDocumentPath(organizationId, caseId, file.name)
    const { error } = await sb.storage.from(LEGAL_DOCUMENTS_BUCKET).upload(path, file, {
      upsert: false, // never overwrite an existing document
      contentType: file.type || undefined,
    })
    return error ? fail(error) : ok({ path })
  },

  async list(organizationId: string, caseId: string): Promise<ServiceResult<{ name: string; path: string; size: number | null; createdAt: string | null }[]>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const prefix = `${organizationId}/${caseId}`
    const { data, error } = await sb.storage.from(LEGAL_DOCUMENTS_BUCKET).list(prefix, { limit: 200, sortBy: { column: 'created_at', order: 'desc' } })
    if (error) return fail(error)
    return ok((data ?? []).map((f) => ({
      name: f.name,
      path: `${prefix}/${f.name}`,
      size: (f.metadata as { size?: number } | null)?.size ?? null,
      createdAt: f.created_at ?? null,
    })))
  },

  /** Short-lived link for an authorized user. Never a public URL. */
  async getSignedUrl(path: string, expiresInSeconds = SIGNED_URL_SECONDS): Promise<ServiceResult<string>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.storage.from(LEGAL_DOCUMENTS_BUCKET).createSignedUrl(path, Math.min(expiresInSeconds, 300))
    return error ? fail(error) : ok(data.signedUrl)
  },

  async download(path: string): Promise<ServiceResult<Blob>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.storage.from(LEGAL_DOCUMENTS_BUCKET).download(path)
    return error ? fail(error) : ok(data)
  },

  async remove(path: string): Promise<ServiceResult<true>> {
    const sb = client()
    if (!sb) return fail(NOT_CONFIGURED)
    const { data, error } = await sb.storage.from(LEGAL_DOCUMENTS_BUCKET).remove([path])
    if (error) return fail(error)
    return data?.length ? ok(true) : fail('Document not found or you are not allowed to delete it')
  },
}
