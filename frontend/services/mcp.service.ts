// MCP (Phase 7): the LawFirm OS MCP server's address, its tool settings,
// approved OAuth clients, external MCP servers for the AI Brain, call history,
// and the signed-in user's connected apps.
//
// Components call these functions and never build queries themselves. Every
// write is enforced again by the database (RLS: mcp.manage) and the mcp /
// mcp-admin Edge Functions, so nothing here is a security boundary. Server
// tokens go to mcp-admin, which stores them in Supabase Vault; the browser
// never reads one back.
import type { OAuthAuthorizationDetails, OAuthGrant } from '@supabase/supabase-js'
import { supabase, supabaseConfig } from '../lib/supabase'
import type { OrgRole, Tables, TablesUpdate } from '../types/database.types'
import type { ServiceResult } from './supabase.service'
import { friendlyError, functionError } from './team.service'

export type McpToolRow = Tables<'mcp_tools'>
export type McpClientRow = Tables<'mcp_clients'>
export type McpServerRow = Tables<'mcp_servers'>
export type McpCallRow = Tables<'mcp_tool_calls'>
export type PendingClient = { client_id: string; client_name: string | null; last_attempt: string; attempts: number }
export type McpAccess = { canUse: boolean; canManage: boolean }
export type { OAuthAuthorizationDetails, OAuthGrant }

const NOT_CONFIGURED = 'Supabase is not configured for this environment'
const ok = <T>(data: T): ServiceResult<T> => ({ data, error: null })
const fail = <T>(error: unknown): ServiceResult<T> => ({ data: null, error: friendlyError(error) })
function affected<T>(data: T[] | null, what: string): ServiceResult<T> {
  return data && data.length ? ok(data[0]!) : fail(`${what} was not changed. You may not have permission.`)
}

/** The address external MCP clients connect to. */
export function getInboundMcpEndpoint(organizationId?: string | null): {
  url: string
  orgUrl: string | null
  transport: string
  isSupabaseConfigured: boolean
  claudeConfigJson: string
} {
  const baseUrl = supabaseConfig.configured
    ? `${supabaseConfig.url}/functions/v1/mcp`
    : `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'}/api/mcp`
  const orgUrl = supabaseConfig.configured && organizationId ? `${baseUrl}?organization=${organizationId}` : null
  const claudeConfigJson = JSON.stringify({ mcpServers: { 'lawfirm-os': { type: 'http', url: baseUrl } } }, null, 2)
  return { url: baseUrl, orgUrl, transport: 'Streamable HTTP', isSupabaseConfigured: supabaseConfig.configured, claudeConfigJson }
}

export const mcpService = {
  /** What the signed-in member may do here. The database checks again on every request. */
  async access(organizationId: string, role: OrgRole, isOrgAdmin: boolean): Promise<ServiceResult<McpAccess>> {
    if (isOrgAdmin) return ok({ canUse: true, canManage: true })
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('role_permissions')
      .select('permission')
      .eq('organization_id', organizationId)
      .eq('role', role)
      .in('permission', ['mcp.use', 'mcp.manage'])
    if (error) return fail(error)
    const held = new Set((data ?? []).map((r) => r.permission))
    return ok({ canUse: held.has('mcp.use') || held.has('mcp.manage'), canManage: held.has('mcp.manage') })
  },

  // -------------------------------------------------------------------------
  // Tools (LawFirm OS tools have server_id null; the rest belong to an external server)
  // -------------------------------------------------------------------------
  async listTools(organizationId: string): Promise<ServiceResult<McpToolRow[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('mcp_tools').select('*').eq('organization_id', organizationId).order('name')
    return error ? fail(error) : ok(data ?? [])
  },

  async updateTool(id: string, patch: Pick<TablesUpdate<'mcp_tools'>, 'enabled' | 'rate_limit_per_minute' | 'allowed_roles' | 'requires_approval'>): Promise<ServiceResult<McpToolRow>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('mcp_tools').update(patch).eq('id', id).select('*')
    return error ? fail(error) : affected(data, 'The tool')
  },

  // -------------------------------------------------------------------------
  // Approved OAuth clients
  // -------------------------------------------------------------------------
  async listClients(organizationId: string): Promise<ServiceResult<McpClientRow[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('mcp_clients').select('*').eq('organization_id', organizationId).order('created_at')
    return error ? fail(error) : ok(data ?? [])
  },

  async addClient(organizationId: string, clientId: string, name: string): Promise<ServiceResult<McpClientRow>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('mcp_clients')
      .insert({ organization_id: organizationId, client_id: clientId.trim(), name: name.trim(), enabled: true })
      .select('*')
      .single()
    return error ? fail(error) : ok(data)
  },

  async setClientEnabled(id: string, enabled: boolean): Promise<ServiceResult<McpClientRow>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('mcp_clients').update({ enabled }).eq('id', id).select('*')
    return error ? fail(error) : affected(data, 'The client')
  },

  async removeClient(id: string): Promise<ServiceResult<true>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('mcp_clients').delete().eq('id', id).select('id')
    return error ? fail(error) : data?.length ? ok(true) : fail('The client was not removed. You may not have permission.')
  },

  /** OAuth clients that tried to connect but are not on the list (from the server's denied 'connect' entries). */
  async pendingClients(organizationId: string, known: string[]): Promise<ServiceResult<PendingClient[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('mcp_tool_calls')
      .select('oauth_client_id, client_name, created_at')
      .eq('organization_id', organizationId)
      .eq('tool_name', 'connect')
      .eq('status', 'denied')
      .not('oauth_client_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) return fail(error)
    const skip = new Set(known)
    const byId = new Map<string, PendingClient>()
    for (const r of data ?? []) {
      const id = r.oauth_client_id!
      if (skip.has(id)) continue
      const p = byId.get(id)
      if (p) p.attempts++
      else byId.set(id, { client_id: id, client_name: r.client_name, last_attempt: r.created_at, attempts: 1 })
    }
    return ok([...byId.values()])
  },

  // -------------------------------------------------------------------------
  // External MCP servers (used by the AI Brain)
  // -------------------------------------------------------------------------
  async listServers(organizationId: string): Promise<ServiceResult<McpServerRow[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('mcp_servers').select('*').eq('organization_id', organizationId).order('name')
    return error ? fail(error) : ok(data ?? [])
  },

  async addServer(input: { organizationId: string; name: string; url: string; transport: 'streamable_http' | 'sse'; authType: 'none' | 'bearer' }): Promise<ServiceResult<McpServerRow>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('mcp_servers')
      .insert({ organization_id: input.organizationId, name: input.name.trim(), url: input.url.trim(), transport: input.transport, auth_type: input.authType, enabled: false })
      .select('*')
      .single()
    return error ? fail(error) : ok(data)
  },

  async updateServer(id: string, patch: Pick<TablesUpdate<'mcp_servers'>, 'enabled' | 'name' | 'url' | 'transport' | 'auth_type'>): Promise<ServiceResult<McpServerRow>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('mcp_servers').update(patch).eq('id', id).select('*')
    return error ? fail(error) : affected(data, 'The server')
  },

  async removeServer(id: string): Promise<ServiceResult<true>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('mcp_servers').delete().eq('id', id).select('id')
    return error ? fail(error) : data?.length ? ok(true) : fail('The server was not removed. You may not have permission.')
  },

  /** Server-side actions: the token goes straight to Vault through mcp-admin. */
  async serverAction(action: 'set_credentials' | 'clear_credentials' | 'sync', serverId: string, token?: string): Promise<ServiceResult<{ ok: boolean; error?: string; tools?: number; added?: number; changedAndDisabled?: number; removedAndDisabled?: number }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.functions.invoke('mcp-admin', { body: { action, serverId, token } })
    if (error) return fail(await functionError(error))
    return ok(data)
  },

  // -------------------------------------------------------------------------
  // History: your own calls, or all calls for mcp.manage / audit.view
  // -------------------------------------------------------------------------
  async listCalls(organizationId: string, limit = 100): Promise<ServiceResult<McpCallRow[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase
      .from('mcp_tool_calls')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .limit(limit)
    return error ? fail(error) : ok(data ?? [])
  },

  // -------------------------------------------------------------------------
  // The signed-in user's connected apps (Supabase Auth OAuth 2.1 server)
  // -------------------------------------------------------------------------
  async listGrants(): Promise<ServiceResult<OAuthGrant[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.auth.oauth.listGrants()
    return error ? fail(oauthError(error)) : ok(data ?? [])
  },

  async revokeGrant(clientId: string): Promise<ServiceResult<true>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { error } = await supabase.auth.oauth.revokeGrant({ clientId })
    return error ? fail(oauthError(error)) : ok(true)
  },

  async authorizationDetails(authorizationId: string): Promise<ServiceResult<OAuthAuthorizationDetails | { redirect_url: string }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId)
    return error ? fail(oauthError(error)) : ok(data)
  },

  async decide(authorizationId: string, approve: boolean): Promise<ServiceResult<string>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const res = approve
      ? await supabase.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true })
    return res.error ? fail(oauthError(res.error)) : ok(res.data.redirect_url)
  },
}

function oauthError(error: { message?: string; status?: number }): string {
  if (error.status === 404) return 'The OAuth server is not enabled for this project, or this request has expired.'
  return error.message ?? 'The request could not be completed'
}
