// Small pieces shared by the MCP settings tabs.
import { useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '../../lib/shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../lib/shadcn/dialog'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'
import { toast } from '../../lib/shadcn/sonner'
import { cn } from '../../lib/shadcn/utils'
import { ORG_ROLES, ORG_ROLE_LABELS } from '../../lib/roles'
import { mcpService, type McpToolRow } from '../../services/mcp.service'
import type { OrgRole } from '../../types/database.types'
import { StatusBadge } from '../../components/ui-bits'

export function Toggle({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50',
        on ? 'border-primary bg-primary' : 'border-input bg-secondary',
      )}
    >
      <span className={cn('inline-block h-3.5 w-3.5 rounded-full bg-card shadow-sm transition-transform', on ? 'translate-x-[18px]' : 'translate-x-[2px]')} />
    </button>
  )
}

export function RiskBadge({ risk }: { risk: string }) {
  const tone = risk === 'high' || risk === 'critical' ? 'red' : risk === 'medium' ? 'amber' : 'neutral'
  return <StatusBadge label={`${risk[0]?.toUpperCase()}${risk.slice(1)} risk`} tone={tone} />
}

export function rolesLabel(roles: OrgRole[] | null): string {
  if (!roles || roles.length === 0) return 'Any role with the permission'
  return roles.map((r) => ORG_ROLE_LABELS[r]).join(', ')
}

export function toolTitle(name: string): string {
  const s = name.replace(/[_-]+/g, ' ').trim()
  return s ? s[0]!.toUpperCase() + s.slice(1) : name
}

/** Turns a tool on or off, with a toast either way. */
export async function setToolEnabled(tool: McpToolRow, enabled: boolean, reload: () => Promise<void>) {
  const res = await mcpService.updateTool(tool.id, { enabled })
  if (res.error !== null) toast.error(res.error)
  else toast.success(`${toolTitle(tool.name)} ${enabled ? 'turned on' : 'turned off'}`)
  await reload()
}

/** Rate limit, allowed roles and (for external tools) whether calls need approval. */
export function ToolSettingsDialog({ tool, onClose, onSaved }: { tool: McpToolRow | null; onClose: () => void; onSaved: () => Promise<void> }) {
  return (
    <Dialog open={Boolean(tool)} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-md bg-popover">
        {tool ? <ToolSettingsForm key={tool.id} tool={tool} onClose={onClose} onSaved={onSaved} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function ToolSettingsForm({ tool, onClose, onSaved }: { tool: McpToolRow; onClose: () => void; onSaved: () => Promise<void> }) {
  const [rate, setRate] = useState(String(tool.rate_limit_per_minute))
  const [roles, setRoles] = useState<Set<OrgRole>>(new Set(tool.allowed_roles ?? []))
  const [needsApproval, setNeedsApproval] = useState(tool.requires_approval)
  const [busy, setBusy] = useState(false)
  const external = tool.server_id !== null
  const rateNum = Number(rate)
  const rateOk = Number.isInteger(rateNum) && rateNum >= 1 && rateNum <= 600

  const save = async () => {
    setBusy(true)
    const res = await mcpService.updateTool(tool.id, {
      rate_limit_per_minute: rateNum,
      allowed_roles: roles.size ? [...roles] : null,
      ...(external ? { requires_approval: needsApproval } : {}),
    })
    setBusy(false)
    if (res.error !== null) { toast.error(res.error); return }
    toast.success(`Saved ${toolTitle(tool.name)}`)
    onClose()
    await onSaved()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{toolTitle(tool.name)}</DialogTitle>
        <DialogDescription>
          {tool.required_permission ? <>Callers also need the <span className="font-mono">{tool.required_permission}</span> permission. </> : null}
          Every call is checked again on the server.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-5 py-1">
        <div className="space-y-1.5">
          <Label htmlFor="rate">Calls per person per minute</Label>
          <Input id="rate" type="number" min={1} max={600} value={rate} onChange={(e) => setRate(e.target.value)} className="w-32 tabular-nums" />
          {!rateOk ? <p className="text-xs text-destructive">Enter a whole number from 1 to 600</p> : null}
        </div>
        <div>
          <div className="text-sm font-medium text-foreground">Roles allowed</div>
          <p className="mb-2 text-xs text-muted-foreground">Leave all unticked to allow any role that holds the permission.</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2">
            {ORG_ROLES.map((r) => {
              const on = roles.has(r)
              return (
                <button
                  key={r}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => setRoles((prev) => { const n = new Set(prev); if (on) n.delete(r); else n.add(r); return n })}
                  className="flex items-center gap-2 rounded-md text-left text-[13px] text-body-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <span className={cn('inline-flex h-4 w-4 items-center justify-center rounded border', on ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card')}>
                    {on ? <Check className="h-3 w-3" strokeWidth={2} /> : null}
                  </span>
                  {ORG_ROLE_LABELS[r]}
                </button>
              )
            })}
          </div>
        </div>
        {external ? (
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-foreground">Requires approval</div>
              <p className="text-xs text-muted-foreground">Approving individual external tool calls is not available yet, so a tool marked this way is never offered to the AI assistant.</p>
            </div>
            <Toggle on={needsApproval} label="Requires approval" onChange={setNeedsApproval} />
          </div>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={save} disabled={busy || !rateOk}>{busy ? <Loader2 className="animate-spin" /> : null} Save</Button>
      </DialogFooter>
    </>
  )
}
