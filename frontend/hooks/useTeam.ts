// Loads everything the Team & Access page shows for one organization and
// reloads one slice after a change. Data access lives in team.service.
import { useCallback, useEffect, useState } from 'react'
import { teamService, type MatterAccessRow, type PermissionRow, type RolePermissionRow, type RoleRow, type TeamMember } from '../services/team.service'
import type { ActivityLog, Case, Department } from '../types/database.types'

export type Matter = Pick<Case, 'id' | 'case_number' | 'title' | 'client_name' | 'status'>
type Slice = 'members' | 'departments' | 'matters' | 'access' | 'permissions' | 'activity'

export function useTeam(organizationId: string | null) {
  const [members, setMembers] = useState<TeamMember[]>([])
  const [departments, setDepartments] = useState<Department[]>([])
  const [matters, setMatters] = useState<Matter[]>([])
  const [access, setAccess] = useState<MatterAccessRow[]>([])
  const [roles, setRoles] = useState<RoleRow[]>([])
  const [permissions, setPermissions] = useState<PermissionRow[]>([])
  const [rolePermissions, setRolePermissions] = useState<RolePermissionRow[]>([])
  const [activity, setActivity] = useState<ActivityLog[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (slices: Slice[]) => {
    if (!organizationId) return
    const jobs: Promise<string | null>[] = []
    const run = <T,>(p: Promise<{ data: T | null; error: string | null }>, set: (v: T) => void) =>
      jobs.push(p.then((r) => { if (r.data) set(r.data); return r.error }))
    if (slices.includes('members')) run(teamService.listMembers(organizationId), setMembers)
    if (slices.includes('departments')) run(teamService.listDepartments(organizationId), setDepartments)
    if (slices.includes('matters')) run(teamService.listMatters(organizationId), setMatters)
    if (slices.includes('access')) run(teamService.listMatterAccess(organizationId), setAccess)
    if (slices.includes('permissions')) {
      run(teamService.listRoles(), setRoles)
      run(teamService.listPermissions(), setPermissions)
      run(teamService.listRolePermissions(organizationId), setRolePermissions)
    }
    if (slices.includes('activity')) run(teamService.listTeamActivity(organizationId), setActivity)
    const errors = (await Promise.all(jobs)).filter(Boolean)
    setError(errors[0] ?? null)
  }, [organizationId])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    load(['members', 'departments', 'matters', 'access', 'permissions', 'activity']).then(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [load])

  return { members, departments, matters, access, roles, permissions, rolePermissions, activity, loading, error, reload: load }
}

export type TeamData = ReturnType<typeof useTeam>

export function memberName(m: TeamMember | undefined | null): string {
  return m?.profile?.full_name || m?.profile?.email || 'Unknown member'
}
