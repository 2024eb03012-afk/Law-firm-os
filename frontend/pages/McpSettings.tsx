// MCP: connect external AI clients to LawFirm OS, manage which tools
// and apps are allowed, add external MCP servers for the AI assistant, and
// review the call history. Every rule shown here is enforced again by the
// database and the mcp / mcp-admin Edge Functions.
import { useState } from 'react'
import { AppWindow, History, Server, Waypoints, Wrench } from 'lucide-react'
import { Banner, EmptyState, ErrorBlock, LoadingBlock, PageHeader, StatStrip } from '../components/ui-bits'
import { Card } from '../lib/shadcn/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../lib/shadcn/tabs'
import { useAuth } from '../auth/AuthProvider'
import { useMcp } from '../hooks/useMcp'
import type { OrgRole } from '../types/database.types'
import { ConnectTab } from './mcp/ConnectTab'
import { ToolsTab } from './mcp/ToolsTab'
import { ClientsTab } from './mcp/ClientsTab'
import { ServersTab } from './mcp/ServersTab'
import { HistoryTab } from './mcp/HistoryTab'

const SUBTITLE = 'Let approved AI clients work with your matters through the Model Context Protocol, and choose which outside tools the AI assistant may use.'

export default function McpSettings({ embedded = false }: { embedded?: boolean } = {}) {
  const auth = useAuth()

  if (auth.status === 'disabled') {
    return (
      <div>
        {!embedded ? <PageHeader title="MCP" subtitle={SUBTITLE} /> : null}
        <Banner icon={<Waypoints />} title="Pending configuration">
          The MCP server runs on Supabase, which is not configured in this environment. The rest of the workspace runs in local demo mode.
        </Banner>
      </div>
    )
  }
  if (!auth.activeOrganization || !auth.activeMembership) {
    return <div>{!embedded ? <PageHeader title="MCP" /> : null}<Card><LoadingBlock rows={4} /></Card></div>
  }
  return (
    <McpWorkspace
      organizationId={auth.activeOrganization.id}
      role={auth.activeMembership.role as OrgRole}
      isOrgAdmin={auth.isOrgAdmin}
      multipleOrganizations={auth.memberships.filter((m) => m.status === 'active').length > 1}
      embedded={embedded}
    />
  )
}

function McpWorkspace({ organizationId, role, isOrgAdmin, multipleOrganizations, embedded }: { organizationId: string; role: OrgRole; isOrgAdmin: boolean; multipleOrganizations: boolean; embedded: boolean }) {
  const mcp = useMcp(organizationId, role, isOrgAdmin)
  const [tab, setTab] = useState('connect')

  if (mcp.loading) return <div>{!embedded ? <PageHeader title="MCP" subtitle={SUBTITLE} /> : null}<Card><LoadingBlock rows={6} /></Card></div>

  if (!mcp.access.canUse) {
    return (
      <div>
        {!embedded ? <PageHeader title="MCP" subtitle={SUBTITLE} /> : null}
        <ErrorBlock message={mcp.error} />
        <Card><EmptyState title="MCP is not enabled for your role" hint="An administrator can give your role the “Connect external MCP clients” permission under Team & Access." icon={<Waypoints />} /></Card>
      </div>
    )
  }

  const knight = mcp.tools.filter((t) => t.server_id === null)
  const day = Date.now() - 24 * 3600 * 1000
  const recent = mcp.calls.filter((c) => new Date(c.created_at).getTime() > day)

  return (
    <div>
      {!embedded ? <PageHeader title="MCP" subtitle={SUBTITLE} art /> : null}
      <ErrorBlock message={mcp.error} />
      <StatStrip
        className="mb-6 sm:grid-cols-2 xl:grid-cols-4"
        items={[
          { label: 'LawFirm OS tools on', value: `${knight.filter((t) => t.enabled).length} of ${knight.length}`, hint: 'Available to approved apps', icon: <Wrench /> },
          { label: 'Approved apps', value: mcp.clients.filter((c) => c.enabled).length, hint: mcp.pending.length ? `${mcp.pending.length} waiting for approval` : 'None waiting', icon: <AppWindow /> },
          { label: 'External servers', value: mcp.servers.filter((s) => s.enabled && s.status === 'connected').length, hint: `Approved and connected, of ${mcp.servers.length}`, icon: <Server /> },
          { label: 'Calls in 24 hours', value: recent.length, hint: `${recent.filter((c) => c.status !== 'succeeded').length} denied, failed or limited`, icon: <History /> },
        ]}
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="connect">Connect</TabsTrigger>
          <TabsTrigger value="tools">LawFirm OS tools</TabsTrigger>
          <TabsTrigger value="clients">Approved apps</TabsTrigger>
          <TabsTrigger value="servers">External servers</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="connect"><ConnectTab mcp={mcp} organizationId={organizationId} multipleOrganizations={multipleOrganizations} /></TabsContent>
        <TabsContent value="tools"><ToolsTab mcp={mcp} /></TabsContent>
        <TabsContent value="clients"><ClientsTab mcp={mcp} organizationId={organizationId} /></TabsContent>
        <TabsContent value="servers"><ServersTab mcp={mcp} organizationId={organizationId} /></TabsContent>
        <TabsContent value="history"><HistoryTab mcp={mcp} /></TabsContent>
      </Tabs>
    </div>
  )
}
