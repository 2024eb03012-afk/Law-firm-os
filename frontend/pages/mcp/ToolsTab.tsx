// The LawFirm OS tools external MCP clients can call. Managers turn them on and
// off and set limits; everyone else sees what is available.
import { useState } from 'react'
import { Card } from '../../lib/shadcn/card'
import { Button } from '../../lib/shadcn/button'
import { StatusBadge } from '../../components/ui-bits'
import type { McpData } from '../../hooks/useMcp'
import type { McpToolRow } from '../../services/mcp.service'
import { Td, Th } from '../team/shared'
import { RiskBadge, Toggle, ToolSettingsDialog, rolesLabel, setToolEnabled, toolTitle } from './shared'

const WRITES = new Set(['create_task', 'update_task', 'draft_client_email', 'create_document_draft'])

export function ToolsTab({ mcp }: { mcp: McpData }) {
  const [editing, setEditing] = useState<McpToolRow | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const manage = mcp.access.canManage
  const tools = mcp.tools.filter((t) => t.server_id === null)

  return (
    <div>
      <p className="mb-4 max-w-3xl text-[13px] leading-5 text-body-foreground">
        Tools act as the person who connected the app and see only the matters that person can see. Tools that change records start off.
        Emails are always saved as drafts waiting for attorney approval.
      </p>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border">
              <tr><Th>Tool</Th><Th>Access</Th><Th className="text-right">Per minute</Th><Th>Status</Th>{manage ? <Th className="w-24" /> : null}</tr>
            </thead>
            <tbody>
              {tools.map((t) => (
                <tr key={t.id} className="border-b border-border last:border-0">
                  <Td className="min-w-[300px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-foreground">{toolTitle(t.name)}</span>
                      <RiskBadge risk={t.risk_level} />
                      {WRITES.has(t.name) ? <StatusBadge label="Writes" tone="slate" /> : null}
                    </div>
                    <div className="mt-1 max-w-xl text-xs leading-[18px] text-muted-foreground">{t.description}</div>
                  </Td>
                  <Td className="text-xs text-muted-foreground">
                    <div>{rolesLabel(t.allowed_roles)}</div>
                    {t.required_permission ? <div className="font-mono">{t.required_permission}</div> : null}
                  </Td>
                  <Td className="text-right tabular-nums text-body-foreground">{t.rate_limit_per_minute}</Td>
                  <Td>
                    {manage ? (
                      <Toggle on={t.enabled} label={`${toolTitle(t.name)} on`} disabled={pending !== null} onChange={async (next) => {
                        setPending(t.id)
                        await setToolEnabled(t, next, mcp.reload)
                        setPending(null)
                      }} />
                    ) : <StatusBadge label={t.enabled ? 'On' : 'Off'} tone={t.enabled ? 'green' : 'neutral'} />}
                  </Td>
                  {manage ? <Td className="text-right"><Button variant="ghost" size="sm" onClick={() => setEditing(t)}>Settings</Button></Td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <ToolSettingsDialog tool={editing} onClose={() => setEditing(null)} onSaved={mcp.reload} />
    </div>
  )
}
