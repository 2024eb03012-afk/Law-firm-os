// How to connect an MCP client, and the apps the signed-in user has allowed.
import { useState } from 'react'
import { Copy, Unplug } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '../../lib/shadcn/card'
import { Button } from '../../lib/shadcn/button'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'
import { toast } from '../../lib/shadcn/sonner'
import { EmptyState } from '../../components/ui-bits'
import { formatDateTime } from '../../lib/domain'
import { getInboundMcpEndpoint, mcpService } from '../../services/mcp.service'
import type { McpData } from '../../hooks/useMcp'
import { ConfirmDialog, Td, Th, type Confirmation } from '../team/shared'

const copy = async (text: string, what: string) => {
  try { await navigator.clipboard.writeText(text); toast.success(`${what} copied`) } catch { toast.error('Copy failed. Select the text and copy it.') }
}

export function ConnectTab({ mcp, organizationId, multipleOrganizations }: { mcp: McpData; organizationId: string; multipleOrganizations: boolean }) {
  const endpoint = getInboundMcpEndpoint(organizationId)
  const url = multipleOrganizations && endpoint.orgUrl ? endpoint.orgUrl : endpoint.url
  const config = JSON.stringify({ mcpServers: { 'lawfirm-os': { type: 'http', url } } }, null, 2)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Server address</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">MCP server URL ({endpoint.transport})</Label>
            <div className="flex gap-2">
              <Input readOnly value={url} className="bg-secondary/50 font-mono text-xs" />
              <Button variant="outline" size="icon" onClick={() => copy(url, 'Server URL')} aria-label="Copy server URL"><Copy className="h-4 w-4" strokeWidth={1.5} /></Button>
            </div>
            {multipleOrganizations ? <p className="text-xs text-muted-foreground">This address includes your active organization because you belong to more than one.</p> : null}
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs text-muted-foreground">Client configuration</Label>
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => copy(config, 'Configuration')}><Copy className="mr-1 h-3 w-3" strokeWidth={1.5} /> Copy</Button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-border bg-secondary/50 p-3 font-mono text-[11px] leading-relaxed text-foreground">{config}</pre>
          </div>
          <ol className="list-decimal space-y-1.5 pl-5 text-[13px] leading-5 text-body-foreground">
            <li>Add the address to your MCP client. It opens a LawFirm OS sign-in page.</li>
            <li>Sign in and allow the app. Your client is then given an access token for your account.</li>
            <li>If an administrator has not approved that app yet, the first connection is refused and shows up for them to approve.</li>
          </ol>
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader className="pb-3"><CardTitle className="text-base">Your connected apps</CardTitle></CardHeader>
        {mcp.grantsError ? (
          <CardContent><p className="text-[13px] text-muted-foreground">{mcp.grantsError}</p></CardContent>
        ) : !mcp.grants?.length ? (
          <EmptyState title="No connected apps" hint="Apps you allow from an MCP client appear here, and you can disconnect them at any time." icon={<Unplug />} />
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-border"><tr><Th>App</Th><Th>Allowed</Th><Th className="w-28" /></tr></thead>
            <tbody>
              {mcp.grants.map((g) => (
                <tr key={g.client.id} className="border-b border-border last:border-0">
                  <Td>
                    <div className="text-foreground">{g.client.name || 'Unnamed app'}</div>
                    <div className="font-mono text-xs text-muted-foreground">{g.client.id}</div>
                  </Td>
                  <Td className="text-muted-foreground">{formatDateTime(g.granted_at)}</Td>
                  <Td className="text-right">
                    <Button variant="outline" size="sm" onClick={() => setConfirmation({
                      title: `Disconnect ${g.client.name || 'this app'}?`,
                      body: 'Its access tokens stop working and it has to ask you again before it can reconnect.',
                      action: 'Disconnect',
                      destructive: true,
                      run: async () => {
                        const res = await mcpService.revokeGrant(g.client.id)
                        if (res.error !== null) { toast.error(res.error); return false }
                        toast.success('Disconnected')
                        await mcp.reload()
                        return true
                      },
                    })}>Disconnect</Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </div>
  )
}
