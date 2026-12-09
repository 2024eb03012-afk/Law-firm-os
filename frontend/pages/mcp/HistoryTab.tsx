// Tool execution history. Members see their own calls; MCP managers and
// auditors see the organization's. Long arguments were redacted by the server.
import { useMemo, useState } from 'react'
import { History } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '../../lib/shadcn/card'
import { EmptyState, FilterPills, StatusBadge } from '../../components/ui-bits'
import { formatDateTime } from '../../lib/domain'
import type { McpData } from '../../hooks/useMcp'
import { Td, Th } from '../team/shared'

const TONE: Record<string, 'green' | 'red' | 'amber' | 'neutral'> = { succeeded: 'green', failed: 'red', denied: 'red', rate_limited: 'amber' }
const LABEL: Record<string, string> = { succeeded: 'Succeeded', failed: 'Failed', denied: 'Denied', rate_limited: 'Rate limited' }
type Filter = 'all' | 'succeeded' | 'denied' | 'failed' | 'rate_limited'

export function HistoryTab({ mcp }: { mcp: McpData }) {
  const [filter, setFilter] = useState<Filter>('all')
  const rows = useMemo(() => (filter === 'all' ? mcp.calls : mcp.calls.filter((c) => c.status === filter)), [mcp.calls, filter])
  const servers = useMemo(() => new Map(mcp.servers.map((s) => [s.id, s.name])), [mcp.servers])

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <FilterPills<Filter>
          label="Filter by result"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All', count: mcp.calls.length },
            { value: 'succeeded', label: 'Succeeded' },
            { value: 'denied', label: 'Denied' },
            { value: 'failed', label: 'Failed' },
            { value: 'rate_limited', label: 'Rate limited' },
          ]}
        />
        <span className="text-xs text-muted-foreground">Latest 100 calls{mcp.access.canManage ? ' across the organization' : ' you made'}</span>
      </div>
      <Card className="overflow-hidden">
        {!rows.length ? <EmptyState title="No calls yet" hint="Calls from MCP clients and the AI assistant's external tools appear here." icon={<History />} /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border"><tr><Th>When</Th><Th>Tool</Th><Th>From</Th><Th>Result</Th><Th className="text-right">Time</Th></tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="border-b border-border align-top last:border-0">
                    <Td className="whitespace-nowrap text-muted-foreground">{formatDateTime(c.created_at)}</Td>
                    <Td>
                      <div className="font-mono text-[13px] text-foreground">{c.tool_name === 'connect' ? 'connection attempt' : c.tool_name}</div>
                      {c.case_id ? <Link to={`/cases/${c.case_id}`} className="text-xs text-gold-ink hover:underline">Open matter</Link> : null}
                    </Td>
                    <Td className="text-xs text-muted-foreground">
                      {c.source === 'ai_brain' ? `AI assistant via ${c.server_id ? servers.get(c.server_id) ?? 'external server' : 'external server'}` : c.client_name ?? 'MCP client'}
                    </Td>
                    <Td>
                      <StatusBadge label={LABEL[c.status] ?? c.status} tone={TONE[c.status] ?? 'neutral'} />
                      {c.error ? <div className="mt-1 max-w-sm text-xs leading-[18px] text-muted-foreground">{c.error}</div> : null}
                    </Td>
                    <Td className="text-right tabular-nums text-muted-foreground">{c.duration_ms !== null ? `${c.duration_ms} ms` : '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
