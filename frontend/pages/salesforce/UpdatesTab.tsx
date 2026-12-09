// Proposed Salesforce updates and what happened to each one.
import { Link } from 'react-router-dom'
import { GitPullRequestArrow } from 'lucide-react'
import { Card } from '../../lib/shadcn/card'
import { EmptyState, StatusBadge } from '../../components/ui-bits'
import { formatDateTime } from '../../lib/domain'
import type { SalesforceData } from '../../hooks/useSalesforce'
import { Td, Th } from '../team/shared'

const STATUS: Record<string, { label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'neutral' }> = {
  pending_approval: { label: 'Waiting for approval', tone: 'amber' },
  queued: { label: 'Approved, writing', tone: 'blue' },
  applying: { label: 'Writing', tone: 'blue' },
  applied: { label: 'Written to Salesforce', tone: 'green' },
  conflict: { label: 'Changed in Salesforce', tone: 'red' },
  failed: { label: 'Failed', tone: 'red' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  cancelled: { label: 'Withdrawn', tone: 'neutral' },
}

export function UpdatesTab({ sf }: { sf: SalesforceData }) {
  const fieldLabel = (object: string, f: string) => sf.connection?.config.objects?.[object as 'Account']?.fields.find((x) => x.name === f)?.label ?? f
  const show = (v: unknown) => (v === null || v === undefined || v === '' ? '(empty)' : String(v))
  if (!sf.updates.length) {
    return <Card><EmptyState title="No updates proposed" hint="Open a record on the Records tab and choose Propose changes. Every update waits for an approver." icon={<GitPullRequestArrow />} /></Card>
  }
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border"><tr><Th>Record</Th><Th>Changes</Th><Th>Status</Th><Th>Requested</Th></tr></thead>
          <tbody>
            {sf.updates.map((u) => {
              const st = STATUS[u.status] ?? { label: u.status, tone: 'neutral' as const }
              return (
                <tr key={u.id} className="border-b border-border align-top last:border-0">
                  <Td>
                    <div className="text-foreground">{u.record_label ?? u.record_id}</div>
                    <div className="text-xs text-muted-foreground">{u.object_name}</div>
                  </Td>
                  <Td className="text-xs leading-5 text-body-foreground">
                    {Object.entries(u.changes).map(([f, c]) => (
                      <div key={f}><span className="text-muted-foreground">{fieldLabel(u.object_name, f)}:</span> {show(c.from)} → <span className="text-foreground">{show(c.to)}</span></div>
                    ))}
                  </Td>
                  <Td>
                    <StatusBadge label={st.label} tone={st.tone} />
                    {u.error ? <div className="mt-1 max-w-xs text-xs leading-[18px] text-muted-foreground">{u.error}</div> : null}
                    {u.status === 'pending_approval' ? <Link to="/approvals" className="mt-1 block text-xs text-gold-ink hover:underline">Open Approval Center</Link> : null}
                  </Td>
                  <Td className="whitespace-nowrap text-muted-foreground">{formatDateTime(u.created_at)}{u.applied_at ? <div className="text-xs">Written {formatDateTime(u.applied_at)}</div> : null}</Td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
