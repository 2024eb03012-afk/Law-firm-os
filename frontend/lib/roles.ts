// Display names for organization and matter roles. The database's roles
// table carries the same names; this copy lets the shell render before it loads.
import type { CaseMemberRole, MembershipStatus, OrgRole } from '../types/database.types'

export const ORG_ROLE_LABELS: Record<OrgRole, string> = {
  owner: 'Owner',
  admin: 'Organization Admin',
  attorney: 'Attorney',
  paralegal: 'Paralegal',
  intake_specialist: 'Intake Specialist',
  operations_manager: 'Operations Manager',
  it_admin: 'IT Administrator',
  member: 'Member',
}

export const ORG_ROLES = Object.keys(ORG_ROLE_LABELS) as OrgRole[]

export const MATTER_ROLE_LABELS: Record<CaseMemberRole, string> = {
  lead: 'Lead',
  editor: 'Editor',
  viewer: 'Viewer',
}

export const MEMBERSHIP_STATUS_LABELS: Record<MembershipStatus, string> = {
  invited: 'Invited',
  active: 'Active',
  suspended: 'Suspended',
}
