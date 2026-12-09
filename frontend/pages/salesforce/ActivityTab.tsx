// Salesforce call log: every request, its result and any error. Members see
// their own calls; integration managers and auditors see the organization's.
import { History } from 'lucide-react'
import { Card } from '../../lib/shadcn/card'
import { EmptyState, StatusBadge } from '../../components/ui-bits'
import { formatDateTime } from '../../lib/domain'
import type { SalesforceData } from '../../hooks/useSalesforce'
import { Td, Th } from '../team/shared'

const ACTION: Record<string, string> = {
  connect: 'Connect', save_app: 'Save app details', authorize: 'Start sign-in', inspect: 'Inspect', set_writable_fields: 'Choose writable fields',
  health_check: 'Health check', health: 'Health check', disconnect: 'Disconnect', list: 'List records', search: 'Search', get: 'Open record',
  propose_update: 'Propose update', apply_update: 'Write update',
}
const TONE = { succeeded: 'green', failed: 'red', denied: 'amber' } as const

export function ActivityTab({ sf }: { sf: SalesforceData }) {
  if (!sf.logs.length) return <Card><EmptyState title="No Salesforce activity yet" icon={<History />} /></Card>
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border"><tr><Th>When</Th><Th>Action</Th><Th>Result</Th><Th className="text-right">Time</Th></tr></thead>
          <tbody>
            {sf.logs.map((l) => {
              const d = (l.details ?? {}) as Record<string, unknown>
              const extra = [d.object, typeof d.count === 'number' ? `${d.count} records` : null].filter(Boolean).join(' · ')
              return (
                <tr key={l.id} className="border-b border-border align-top last:border-0">
                  <Td className="whitespace-nowrap text-muted-foreground">{formatDateTime(l.created_at)}</Td>
                  <Td><div className="text-foreground">{ACTION[l.action] ?? l.action}</div>{extra ? <div className="text-xs text-muted-foreground">{extra}</div> : null}</Td>
                  <Td>
                    <StatusBadge label={l.status[0]!.toUpperCase() + l.status.slice(1)} tone={TONE[l.status as keyof typeof TONE] ?? 'neutral'} />
                    {l.error ? <div className="mt-1 max-w-md text-xs leading-[18px] text-muted-foreground">{l.error}</div> : null}
                  </Td>
                  <Td className="text-right tabular-nums text-muted-foreground">{l.duration_ms !== null ? `${l.duration_ms} ms` : '—'}</Td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
