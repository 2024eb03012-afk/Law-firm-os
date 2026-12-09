// OAuth apps approved for this organization. A token issued to any other app
// is refused by the MCP server, and its first attempt is listed here.
import { useState } from 'react'
import { AppWindow, Loader2 } from 'lucide-react'
import { Card, CardHeader, CardTitle } from '../../lib/shadcn/card'
import { Button } from '../../lib/shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../lib/shadcn/dialog'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'
import { toast } from '../../lib/shadcn/sonner'
import { EmptyState } from '../../components/ui-bits'
import { formatDateTime } from '../../lib/domain'
import { mcpService } from '../../services/mcp.service'
import type { McpData } from '../../hooks/useMcp'
import { ConfirmDialog, Td, Th, type Confirmation } from '../team/shared'
import { Toggle } from './shared'

export function ClientsTab({ mcp, organizationId }: { mcp: McpData; organizationId: string }) {
  const manage = mcp.access.canManage
  const [adding, setAdding] = useState<{ clientId: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [pendingToggle, setPendingToggle] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)

  const add = async () => {
    if (!adding) return
    setBusy(true)
    const res = await mcpService.addClient(organizationId, adding.clientId, adding.name)
    setBusy(false)
    if (res.error !== null) { toast.error(res.error); return }
    toast.success(`${res.data.name} approved`)
    setAdding(null)
    await mcp.reload()
  }

  return (
    <div className="space-y-6">
      {manage && mcp.pending.length ? (
        <Card className="overflow-hidden">
          <CardHeader className="pb-3"><CardTitle className="text-base">Waiting for approval</CardTitle></CardHeader>
          <table className="w-full text-sm">
            <thead className="border-y border-border"><tr><Th>App</Th><Th>Last attempt</Th><Th className="text-right">Attempts</Th><Th className="w-28" /></tr></thead>
            <tbody>
              {mcp.pending.map((p) => (
                <tr key={p.client_id} className="border-b border-border last:border-0">
                  <Td>
                    <div className="text-foreground">{p.client_name ?? 'Unnamed app'}</div>
                    <div className="font-mono text-xs text-muted-foreground">{p.client_id}</div>
                  </Td>
                  <Td className="text-muted-foreground">{formatDateTime(p.last_attempt)}</Td>
                  <Td className="text-right tabular-nums">{p.attempts}</Td>
                  <Td className="text-right"><Button size="sm" onClick={() => setAdding({ clientId: p.client_id, name: p.client_name ?? '' })}>Review</Button></Td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-4 p-5 pb-3">
          <CardTitle className="text-base">Approved apps</CardTitle>
          {manage ? <Button size="sm" variant="outline" onClick={() => setAdding({ clientId: '', name: '' })}>Add app</Button> : null}
        </div>
        {!mcp.clients.length ? (
          <EmptyState title="No apps approved yet" hint="Apps signed in with LawFirm OS cannot reach any matter until they are approved here. LawFirm OS's own sessions do not need approval." icon={<AppWindow />} />
        ) : (
          <table className="w-full text-sm">
            <thead className="border-y border-border"><tr><Th>App</Th><Th>Approved</Th><Th>Allowed</Th>{manage ? <Th className="w-28" /> : null}</tr></thead>
            <tbody>
              {mcp.clients.map((c) => (
                <tr key={c.id} className="border-b border-border last:border-0">
                  <Td>
                    <div className="text-foreground">{c.name}</div>
                    <div className="font-mono text-xs text-muted-foreground">{c.client_id}</div>
                  </Td>
                  <Td className="text-muted-foreground">{c.approved_at ? formatDateTime(c.approved_at) : '—'}</Td>
                  <Td>
                    {manage ? (
                      <Toggle on={c.enabled} label={`${c.name} allowed`} disabled={pendingToggle !== null} onChange={async (next) => {
                        setPendingToggle(c.id)
                        const res = await mcpService.setClientEnabled(c.id, next)
                        if (res.error !== null) toast.error(res.error)
                        else toast.success(`${c.name} ${next ? 'allowed' : 'blocked'}`)
                        await mcp.reload()
                        setPendingToggle(null)
                      }} />
                    ) : <span className="text-muted-foreground">{c.enabled ? 'Yes' : 'No'}</span>}
                  </Td>
                  {manage ? (
                    <Td className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => setConfirmation({
                        title: `Remove ${c.name}?`,
                        body: 'Tokens issued to this app are refused from the next request. People who allowed it can still see it under Connected apps.',
                        action: 'Remove',
                        destructive: true,
                        run: async () => {
                          const res = await mcpService.removeClient(c.id)
                          if (res.error !== null) { toast.error(res.error); return false }
                          toast.success('Removed')
                          await mcp.reload()
                          return true
                        },
                      })}>Remove</Button>
                    </Td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Dialog open={Boolean(adding)} onOpenChange={(open) => { if (!open && !busy) setAdding(null) }}>
        <DialogContent className="max-w-md bg-popover">
          <DialogHeader>
            <DialogTitle>Approve an app</DialogTitle>
            <DialogDescription>
              Members can connect this app to LawFirm OS. It acts as each member and sees only what they can see. Check that you trust its publisher first.
            </DialogDescription>
          </DialogHeader>
          {adding ? (
            <div className="space-y-4 py-1">
              <div className="space-y-1.5">
                <Label htmlFor="client-name">Name</Label>
                <Input id="client-name" value={adding.name} maxLength={200} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="client-id">App id</Label>
                <Input id="client-id" value={adding.clientId} maxLength={200} className="font-mono text-xs" onChange={(e) => setAdding({ ...adding, clientId: e.target.value })} />
                <p className="text-xs text-muted-foreground">Shown on the sign-in page the app opens, and in the list above after its first attempt.</p>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(null)} disabled={busy}>Cancel</Button>
            <Button onClick={add} disabled={busy || !adding?.clientId.trim() || !adding?.name.trim()}>{busy ? <Loader2 className="animate-spin" /> : null} Approve</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </div>
  )
}
