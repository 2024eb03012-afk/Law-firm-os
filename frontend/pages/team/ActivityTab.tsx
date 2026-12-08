// Team activity: membership, department, matter access and permission
// changes, newest first, with who made each change.
import { History } from 'lucide-react'
import { Card } from '../../lib/shadcn/card'
import { EmptyState } from '../../components/ui-bits'
import { memberName, type TeamData } from '../../hooks/useTeam'
import { MATTER_ROLE_LABELS, MEMBERSHIP_STATUS_LABELS, ORG_ROLE_LABELS } from '../../lib/roles'
import { formatDateTime } from '../../lib/domain'
import type { ActivityLog, CaseMemberRole, MembershipStatus, OrgRole } from '../../types/database.types'

type Details = Record<string, string | null | undefined>

export function describeActivity(log: ActivityLog, nameOf: (userId: string | null | undefined) => string, deptOf: (id: string | null | undefined) => string): string {
  const d = (log.details ?? {}) as Details
  const who = nameOf(d.user_id)
  const role = (r?: string | null) => (r ? ORG_ROLE_LABELS[r as OrgRole] ?? r : '—')
  const status = (s?: string | null) => (s ? MEMBERSHIP_STATUS_LABELS[s as MembershipStatus] ?? s : '—')
  const matterRole = (r?: string | null) => (r ? MATTER_ROLE_LABELS[r as CaseMemberRole]?.toLowerCase() ?? r : '—')
  switch (log.action) {
    case 'member.invited': return `Invited ${who} as ${role(d.role)}`
    case 'member.removed': return d.status === 'invited' ? `Cancelled the invitation for ${who}` : `Removed ${who}`
    case 'member.role_changed': return `Changed ${who} from ${role(d.from)} to ${role(d.to)}`
    case 'member.status_changed': return `${d.to === 'suspended' ? 'Suspended' : d.to === 'active' ? 'Reactivated' : `Set ${status(d.to)} for`} ${who}`
    case 'member.department_changed': return `Moved ${who} to ${d.to ? deptOf(d.to) : 'no department'}`
    case 'membership.accepted': return 'Accepted the invitation'
    case 'department.created': return `Created department ${d.name}`
    case 'department.updated': return d.from_name && d.from_name !== d.name ? `Renamed department ${d.from_name} to ${d.name}` : `Updated department ${d.name}`
    case 'department.deleted': return `Deleted department ${d.name}`
    case 'case_member.added': return `Gave ${who} ${matterRole(d.role)} access to a matter`
    case 'case_member.removed': return `Removed ${who} from a matter`
    case 'case_member.role_changed': return `Changed ${who} from ${matterRole(d.from)} to ${matterRole(d.to)} on a matter`
    case 'role_permission.granted': return `Granted “${d.permission}” to ${role(d.role)}`
    case 'role_permission.revoked': return `Removed “${d.permission}” from ${role(d.role)}`
    default: return log.action
  }
}

export function ActivityTab({ team }: { team: TeamData }) {
  const byUser = new Map(team.members.map((m) => [m.user_id, m]))
  const depts = new Map(team.departments.map((d) => [d.id, d.name]))
  const nameOf = (id: string | null | undefined) => (id ? (byUser.has(id) ? memberName(byUser.get(id)) : 'a former member') : 'someone')
  const deptOf = (id: string | null | undefined) => (id ? depts.get(id) ?? 'a deleted department' : 'no department')

  return (
    <Card className="overflow-hidden">
      {team.activity.length === 0 ? (
        <EmptyState title="No team activity yet" hint="Invitations, role changes, departments and matter access changes are recorded here." icon={<History />} />
      ) : (
        <ol className="divide-y divide-border">
          {team.activity.map((log) => (
            <li key={log.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-5 py-3.5 text-sm">
              <span className="w-40 shrink-0 text-xs tabular-nums text-muted-foreground">{formatDateTime(log.created_at)}</span>
              <span className="min-w-0 flex-1 text-foreground">{describeActivity(log, nameOf, deptOf)}</span>
              <span className="text-xs text-muted-foreground">by {log.actor_id ? nameOf(log.actor_id) : 'the system'}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}
