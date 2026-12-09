// Team administration: members, invitations, departments, matter access,
// role permissions and the team activity log.
//
// Components call these functions and never build queries themselves.
// Every write is checked again by the database (RLS policies plus the
// membership, last-owner and case-member guards), so nothing here is a
// security boundary. Invitations go through the invite-user Edge Function,
// which holds the only server-side key; the browser never sees it.
import { supabase } from '../lib/supabase'
import type {
  ActivityLog, Case, CaseMember, CaseMemberRole, Department, MembershipStatus, OrganizationMember, OrgRole, Profile, Tables,
} from '../types/database.types'
import type { ServiceResult } from './supabase.service'

export type RoleRow = Tables<'roles'>
export type PermissionRow = Tables<'permissions'>
export type RolePermissionRow = Tables<'role_permissions'>
export type TeamMember = OrganizationMember & { profile: Pick<Profile, 'id' | 'email' | 'full_name' | 'title' | 'status'> | null }
export type MatterAccessRow = CaseMember & { case: Pick<Case, 'id' | 'case_number' | 'title' | 'client_name' | 'status'> | null }

const NOT_CONFIGURED = 'Supabase is not configured for this environment'

/** Turn database and API errors into sentences an admin can act on. */
export function friendlyError(error: unknown): string {
  const e = (error ?? {}) as { message?: string; code?: string; details?: string }
  const message = e.message ?? (typeof error === 'string' ? error : 'Something went wrong')
  const code = e.code ?? ''
  if (/at least one active owner/i.test(message)) return 'An organization must keep at least one active owner. Make someone else an owner first.'
  if (code === '23505') return 'That already exists'
  if (code === '23503') return 'A linked record no longer exists. Refresh and try again.'
  if (code === 'PGRST116') return 'Not found, or you no longer have access to it'
  if (/row-level security|permission denied/i.test(message)) return 'You do not have permission to do that'
  if (/Failed to fetch|NetworkError/i.test(message)) return 'Could not reach the server. Check your connection and try again.'
  return message
}

const ok = <T>(data: T): ServiceResult<T> => ({ data, error: null })
const fail = <T>(error: unknown): ServiceResult<T> => ({ data: null, error: friendlyError(error) })

// When an update or delete matches no row, RLS hid it: say so instead of "success".
function affected<T>(data: T[] | null, what: string): ServiceResult<T> {
  return data && data.length ? ok(data[0]!) : fail(`${what} was not changed. You may not have permission.`)
}

export const teamService = {
  // -------------------------------------------------------------------------
  // Members
  // -------------------------------------------------------------------------
  async listMembers(organizationId: string): Promise<ServiceResult<TeamMember[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('organization_members')
      .select('*, profile:profiles!organization_members_user_id_fkey(id, email, full_name, title, status)')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: true })
    return error ? fail(error) : ok((data ?? []) as unknown as TeamMember[])
  },

  async invite(input: {
    organizationId: string
    email: string
    role: OrgRole
    departmentId?: string | null
    fullName?: string | null
  }): Promise<ServiceResult<{ emailSent: boolean; existingAccount: boolean }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.functions.invoke('invite-user', {
      body: { action: 'invite', ...input, redirectTo: `${window.location.origin}/auth/confirm` },
    })
    if (error) return fail(await functionError(error))
    return ok(data as { emailSent: boolean; existingAccount: boolean })
  },

  async resendInvitation(organizationId: string, userId: string): Promise<ServiceResult<{ emailSent: boolean; existingAccount: boolean }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.functions.invoke('invite-user', {
      body: { action: 'resend', organizationId, userId, redirectTo: `${window.location.origin}/auth/confirm` },
    })
    if (error) return fail(await functionError(error))
    return ok(data as { emailSent: boolean; existingAccount: boolean })
  },

  async updateMember(
    memberId: string,
    changes: { role?: OrgRole; status?: Exclude<MembershipStatus, 'invited'>; department_id?: string | null },
  ): Promise<ServiceResult<OrganizationMember>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('organization_members').update(changes).eq('id', memberId).select('*')
    return error ? fail(error) : affected(data, 'The member')
  },

  async removeMember(memberId: string): Promise<ServiceResult<true>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('organization_members').delete().eq('id', memberId).select('id')
    if (error) return fail(error)
    return data?.length ? ok(true) : fail('The member was not removed. You may not have permission.')
  },

  // -------------------------------------------------------------------------
  // Departments
  // -------------------------------------------------------------------------
  async listDepartments(organizationId: string): Promise<ServiceResult<Department[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('departments').select('*').eq('organization_id', organizationId).order('name')
    return error ? fail(error) : ok(data ?? [])
  },

  async createDepartment(organizationId: string, name: string, description: string | null): Promise<ServiceResult<Department>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('departments')
      .insert({ organization_id: organizationId, name: name.trim(), description: description?.trim() || null })
      .select('*')
      .single()
    return error ? fail(error) : ok(data)
  },

  async updateDepartment(id: string, changes: { name?: string; description?: string | null; status?: Department['status'] }): Promise<ServiceResult<Department>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('departments').update(changes).eq('id', id).select('*')
    return error ? fail(error) : affected(data, 'The department')
  },

  async deleteDepartment(id: string): Promise<ServiceResult<true>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('departments').delete().eq('id', id).select('id')
    if (error) return fail(error)
    return data?.length ? ok(true) : fail('The department was not deleted. You may not have permission.')
  },

  // -------------------------------------------------------------------------
  // Matter access
  // -------------------------------------------------------------------------
  async listMatters(organizationId: string): Promise<ServiceResult<Pick<Case, 'id' | 'case_number' | 'title' | 'client_name' | 'status'>[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('cases')
      .select('id, case_number, title, client_name, status')
      .eq('organization_id', organizationId)
      .order('case_number')
      .limit(500)
    return error ? fail(error) : ok(data ?? [])
  },

  async listMatterAccess(organizationId: string): Promise<ServiceResult<MatterAccessRow[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('case_members')
      .select('*, case:cases(id, case_number, title, client_name, status)')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
    return error ? fail(error) : ok((data ?? []) as unknown as MatterAccessRow[])
  },

  async grantMatterAccess(organizationId: string, caseId: string, userId: string, role: CaseMemberRole): Promise<ServiceResult<CaseMember>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('case_members')
      .insert({ organization_id: organizationId, case_id: caseId, user_id: userId, role })
      .select('*')
      .single()
    return error ? fail(error) : ok(data)
  },

  async changeMatterRole(id: string, role: CaseMemberRole): Promise<ServiceResult<CaseMember>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('case_members').update({ role }).eq('id', id).select('*')
    return error ? fail(error) : affected(data, 'The matter access')
  },

  async revokeMatterAccess(id: string): Promise<ServiceResult<true>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('case_members').delete().eq('id', id).select('id')
    if (error) return fail(error)
    return data?.length ? ok(true) : fail('Access was not removed. You may not have permission.')
  },

  // -------------------------------------------------------------------------
  // Roles and permissions
  // -------------------------------------------------------------------------
  async listRoles(): Promise<ServiceResult<RoleRow[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('roles').select('*').order('sort_order')
    return error ? fail(error) : ok(data ?? [])
  },

  async listPermissions(): Promise<ServiceResult<PermissionRow[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('permissions').select('*').order('category').order('key')
    return error ? fail(error) : ok(data ?? [])
  },

  async listRolePermissions(organizationId: string): Promise<ServiceResult<RolePermissionRow[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('role_permissions').select('*').eq('organization_id', organizationId)
    return error ? fail(error) : ok(data ?? [])
  },

  async setRolePermission(organizationId: string, role: OrgRole, permission: string, granted: boolean): Promise<ServiceResult<true>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    if (granted) {
      const { error } = await supabase.from('role_permissions').insert({ organization_id: organizationId, role, permission })
      return error ? fail(error) : ok(true)
    }
    const { data, error } = await supabase
      .from('role_permissions')
      .delete()
      .eq('organization_id', organizationId)
      .eq('role', role)
      .eq('permission', permission)
      .select('permission')
    if (error) return fail(error)
    return data?.length ? ok(true) : fail('The permission was not changed. You may not have permission.')
  },

  // -------------------------------------------------------------------------
  // Activity
  // -------------------------------------------------------------------------
  /** Team and access changes. RLS returns only what the caller may read. */
  async listTeamActivity(organizationId: string, limit = 100): Promise<ServiceResult<ActivityLog[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('activity_logs')
      .select('*')
      .eq('organization_id', organizationId)
      .or('action.like.member.%,action.like.department.%,action.like.case_member.%,action.like.role_permission.%,action.like.membership.%')
      .order('created_at', { ascending: false })
      .limit(limit)
    return error ? fail(error) : ok(data ?? [])
  },
}

// supabase-js wraps non-2xx function responses; the JSON body carries our message.
export async function functionError(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response }).context
  if (ctx && typeof ctx.json === 'function') {
    try {
      const body = (await ctx.clone().json()) as { error?: string }
      if (body?.error) return body.error
    } catch {
      // not JSON
    }
    if (ctx.status === 404) return 'The invitation service is not deployed yet (pending configuration)'
  }
  return friendlyError(error)
}
