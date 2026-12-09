// External MCP servers the AI Brain may use. A server is added switched off;
// its token goes to Supabase Vault through the mcp-admin function; "Check and
// load tools" connects from the server side and lists its tools, which start
// off. A tool whose description or inputs change is switched off again.
import { useState } from 'react'
import { Loader2, Server } from 'lucide-react'
import { Card } from '../../lib/shadcn/card'
import { Button } from '../../lib/shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../lib/shadcn/dialog'
import { DropdownMenuItem, DropdownMenuSeparator } from '../../lib/shadcn/dropdown-menu'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../lib/shadcn/select'
import { toast } from '../../lib/shadcn/sonner'
import { EmptyState, StatusBadge } from '../../components/ui-bits'
import { formatDateTime, titleize } from '../../lib/domain'
import { mcpService, type McpServerRow, type McpToolRow } from '../../services/mcp.service'
import type { McpData } from '../../hooks/useMcp'
import { ConfirmDialog, RowMenu, Td, Th, type Confirmation } from '../team/shared'
import { RiskBadge, Toggle, ToolSettingsDialog, setToolEnabled } from './shared'

type Draft = { name: string; url: string; transport: 'streamable_http' | 'sse'; authType: 'none' | 'bearer' }
const STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'neutral'> = { connected: 'green', pending_configuration: 'amber', error: 'red', disconnected: 'neutral' }

export function ServersTab({ mcp, organizationId }: { mcp: McpData; organizationId: string }) {
  const manage = mcp.access.canManage
  const [draft, setDraft] = useState<Draft | null>(null)
  const [tokenFor, setTokenFor] = useState<McpServerRow | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [editingTool, setEditingTool] = useState<McpToolRow | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)

  const add = async () => {
    if (!draft) return
    setBusy('add')
    const res = await mcpService.addServer({ organizationId, ...draft })
    setBusy(null)
    if (res.error !== null) { toast.error(res.error); return }
    toast.success(`${res.data.name} added. Save its token if it needs one, then check it.`)
    setDraft(null)
    await mcp.reload()
  }

  const saveToken = async () => {
    if (!tokenFor) return
    setBusy('token')
    const res = await mcpService.serverAction('set_credentials', tokenFor.id, token)
    setBusy(null)
    setToken('')
    if (res.error !== null) { toast.error(res.error); return }
    toast.success('Token saved')
    setTokenFor(null)
    await mcp.reload()
  }

  const sync = async (s: McpServerRow) => {
    setBusy(s.id)
    const res = await mcpService.serverAction('sync', s.id)
    setBusy(null)
    if (res.error !== null) toast.error(res.error)
    else if (!res.data.ok) toast.error(res.data.error ?? 'Could not connect')
    else {
      const parts = [`${res.data.tools} tools`, res.data.added ? `${res.data.added} new (off)` : null,
        res.data.changedAndDisabled ? `${res.data.changedAndDisabled} changed and turned off` : null,
        res.data.removedAndDisabled ? `${res.data.removedAndDisabled} no longer offered` : null].filter(Boolean)
      toast.success(`${s.name}: ${parts.join(', ')}`)
    }
    await mcp.reload()
  }

  const update = async (s: McpServerRow, patch: { enabled: boolean }) => {
    setBusy(s.id)
    const res = await mcpService.updateServer(s.id, patch)
    setBusy(null)
    if (res.error !== null) toast.error(res.error)
    else toast.success(`${s.name} ${patch.enabled ? 'approved for the AI Brain' : 'switched off'}`)
    await mcp.reload()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-3xl text-[13px] leading-5 text-body-foreground">
          The AI assistant can use tools from servers listed here once a server is approved and checked, and each tool is turned on.
          Servers must use HTTPS on a public address. Results from these servers are treated as data, never as instructions.
        </p>
        {manage ? <Button variant="outline" onClick={() => setDraft({ name: '', url: 'https://', transport: 'streamable_http', authType: 'bearer' })}>Add server</Button> : null}
      </div>

      {!mcp.servers.length ? (
        <Card><EmptyState title="No external MCP servers" hint={manage ? 'Add a server your firm trusts. Nothing is connected until you check it.' : 'An administrator can add servers for the AI assistant.'} icon={<Server />} /></Card>
      ) : mcp.servers.map((s) => {
        const tools = mcp.tools.filter((t) => t.server_id === s.id)
        return (
          <Card key={s.id} className="overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-4 p-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="knight-title text-[17px] text-foreground">{s.name}</span>
                  <StatusBadge label={titleize(s.status)} tone={STATUS_TONE[s.status] ?? 'neutral'} />
                  {s.enabled ? <StatusBadge label="Approved" tone="blue" /> : <StatusBadge label="Not approved" tone="neutral" />}
                </div>
                <div className="mt-1 truncate font-mono text-xs text-muted-foreground">{s.url}</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {s.auth_type === 'none' ? 'No token' : s.credentials_set_at ? `Token saved ${formatDateTime(s.credentials_set_at)}` : 'Token needed'}
                  {s.last_seen_at ? <> · Last checked {formatDateTime(s.last_seen_at)}</> : null}
                </div>
                {s.last_error ? <div className="mt-2 text-xs text-destructive">{s.last_error}</div> : null}
              </div>
              {manage ? (
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => sync(s)}>
                    {busy === s.id ? <Loader2 className="animate-spin" /> : null} Check and load tools
                  </Button>
                  <RowMenu label={`${s.name} actions`}>
                    <DropdownMenuItem onSelect={() => update(s, { enabled: !s.enabled })}>{s.enabled ? 'Switch off' : 'Approve for the AI Brain'}</DropdownMenuItem>
                    {s.auth_type !== 'none' ? <DropdownMenuItem onSelect={() => { setToken(''); setTokenFor(s) }}>{s.credentials_set_at ? 'Replace token' : 'Save token'}</DropdownMenuItem> : null}
                    {s.credentials_set_at ? (
                      <DropdownMenuItem onSelect={async () => {
                        const res = await mcpService.serverAction('clear_credentials', s.id)
                        if (res.error !== null) toast.error(res.error); else toast.success('Token deleted')
                        await mcp.reload()
                      }}>Delete token</DropdownMenuItem>
                    ) : null}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-destructive" onSelect={() => setConfirmation({
                      title: `Remove ${s.name}?`,
                      body: 'Its tools and saved token are deleted. Call history is kept.',
                      action: 'Remove',
                      destructive: true,
                      run: async () => {
                        const res = await mcpService.removeServer(s.id)
                        if (res.error !== null) { toast.error(res.error); return false }
                        toast.success('Removed')
                        await mcp.reload()
                        return true
                      },
                    })}>Remove server</DropdownMenuItem>
                  </RowMenu>
                </div>
              ) : null}
            </div>
            {tools.length ? (
              <table className="w-full text-sm">
                <thead className="border-y border-border"><tr><Th>Tool</Th><Th className="text-right">Per minute</Th><Th>On</Th>{manage ? <Th className="w-24" /> : null}</tr></thead>
                <tbody>
                  {tools.map((t) => (
                    <tr key={t.id} className="border-b border-border last:border-0">
                      <Td className="min-w-[280px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[13px] text-foreground">{t.name}</span>
                          <RiskBadge risk={t.risk_level} />
                          {t.requires_approval ? <StatusBadge label="Requires approval" tone="amber" /> : null}
                        </div>
                        {t.description ? <div className="mt-1 line-clamp-2 max-w-xl text-xs leading-[18px] text-muted-foreground">{t.description}</div> : null}
                      </Td>
                      <Td className="text-right tabular-nums">{t.rate_limit_per_minute}</Td>
                      <Td>
                        {manage
                          ? <Toggle on={t.enabled} label={`${t.name} on`} disabled={busy !== null} onChange={async (next) => { setBusy(t.id); await setToolEnabled(t, next, mcp.reload); setBusy(null) }} />
                          : <span className="text-muted-foreground">{t.enabled ? 'Yes' : 'No'}</span>}
                      </Td>
                      {manage ? <Td className="text-right"><Button variant="ghost" size="sm" onClick={() => setEditingTool(t)}>Settings</Button></Td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </Card>
        )
      })}

      <Dialog open={Boolean(draft)} onOpenChange={(open) => { if (!open && busy === null) setDraft(null) }}>
        <DialogContent className="max-w-md bg-popover">
          <DialogHeader>
            <DialogTitle>Add an MCP server</DialogTitle>
            <DialogDescription>It stays switched off until you approve it. Changing its address later switches it off again.</DialogDescription>
          </DialogHeader>
          {draft ? (
            <div className="space-y-4 py-1">
              <div className="space-y-1.5"><Label htmlFor="srv-name">Name</Label><Input id="srv-name" value={draft.name} maxLength={120} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
              <div className="space-y-1.5"><Label htmlFor="srv-url">Address</Label><Input id="srv-url" value={draft.url} className="font-mono text-xs" onChange={(e) => setDraft({ ...draft, url: e.target.value })} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Transport</Label>
                  <Select value={draft.transport} onValueChange={(v) => setDraft({ ...draft, transport: v as Draft['transport'] })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="streamable_http">Streamable HTTP</SelectItem><SelectItem value="sse">SSE (older servers)</SelectItem></SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Sign-in</Label>
                  <Select value={draft.authType} onValueChange={(v) => setDraft({ ...draft, authType: v as Draft['authType'] })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="bearer">Access token</SelectItem><SelectItem value="none">None</SelectItem></SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)} disabled={busy !== null}>Cancel</Button>
            <Button onClick={add} disabled={busy !== null || !draft?.name.trim() || !/^https:\/\/[^\s/]+/.test(draft?.url ?? '')}>{busy === 'add' ? <Loader2 className="animate-spin" /> : null} Add</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(tokenFor)} onOpenChange={(open) => { if (!open && busy === null) { setTokenFor(null); setToken('') } }}>
        <DialogContent className="max-w-md bg-popover">
          <DialogHeader>
            <DialogTitle>Token for {tokenFor?.name}</DialogTitle>
            <DialogDescription>Stored in Supabase Vault on the server. It cannot be viewed again, only replaced or deleted.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-1">
            <Label htmlFor="srv-token">Access token</Label>
            <Input id="srv-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setTokenFor(null); setToken('') }} disabled={busy !== null}>Cancel</Button>
            <Button onClick={saveToken} disabled={busy !== null || token.trim().length < 8}>{busy === 'token' ? <Loader2 className="animate-spin" /> : null} Save token</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ToolSettingsDialog tool={editingTool} onClose={() => setEditingTool(null)} onSaved={mcp.reload} />
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </div>
  )
}

