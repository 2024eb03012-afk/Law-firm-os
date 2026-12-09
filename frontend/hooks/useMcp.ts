// Loads everything the MCP settings page shows for one organization.
import { useCallback, useEffect, useState } from 'react'
import {
  mcpService, type McpAccess, type McpCallRow, type McpClientRow, type McpServerRow, type McpToolRow, type OAuthGrant, type PendingClient,
} from '../services/mcp.service'
import type { OrgRole } from '../types/database.types'

export type McpData = {
  loading: boolean
  error: string | null
  access: McpAccess
  tools: McpToolRow[]
  clients: McpClientRow[]
  pending: PendingClient[]
  servers: McpServerRow[]
  calls: McpCallRow[]
  grants: OAuthGrant[] | null
  grantsError: string | null
  reload: () => Promise<void>
}

export function useMcp(organizationId: string, role: OrgRole, isOrgAdmin: boolean): McpData {
  const [state, setState] = useState<Omit<McpData, 'reload'>>({
    loading: true, error: null, access: { canUse: false, canManage: false },
    tools: [], clients: [], pending: [], servers: [], calls: [], grants: null, grantsError: null,
  })

  const reload = useCallback(async () => {
    const access = await mcpService.access(organizationId, role, isOrgAdmin)
    if (access.error !== null) { setState((s) => ({ ...s, loading: false, error: access.error })); return }
    const [tools, servers, calls, grants] = await Promise.all([
      mcpService.listTools(organizationId),
      mcpService.listServers(organizationId),
      mcpService.listCalls(organizationId),
      mcpService.listGrants(),
    ])
    let clients: McpClientRow[] = []
    let pending: PendingClient[] = []
    let clientError: string | null = null
    if (access.data.canUse) {
      const c = await mcpService.listClients(organizationId)
      if (c.error !== null) clientError = c.error
      else {
        clients = c.data
        if (access.data.canManage) {
          const p = await mcpService.pendingClients(organizationId, clients.map((x) => x.client_id))
          if (p.error !== null) clientError = p.error
          else pending = p.data
        }
      }
    }
    setState({
      loading: false,
      error: tools.error ?? servers.error ?? calls.error ?? clientError,
      access: access.data,
      tools: tools.data ?? [],
      servers: servers.data ?? [],
      calls: calls.data ?? [],
      clients,
      pending,
      grants: grants.data,
      grantsError: grants.error,
    })
  }, [organizationId, role, isOrgAdmin])

  useEffect(() => { void reload() }, [reload])
  return { ...state, reload }
}
