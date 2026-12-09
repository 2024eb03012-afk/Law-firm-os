import { supabase } from '../lib/supabase'
import { dataOrganization } from '../lib/live'
import { friendlyError } from './team.service'
import type { IntegrationRow } from '../lib/api-types'

function mapConnectionStatus(status?: string | null): 'connected' | 'error' | 'not_connected' {
  if (status === 'connected') return 'connected'
  if (status === 'error' || status === 'expired' || status === 'revoked') return 'error'
  return 'not_connected'
}

export async function listIntegrations(): Promise<{ rows: IntegrationRow[] } | { error: string }> {
  if (!supabase) return { error: 'Supabase is not configured' }
  const orgId = dataOrganization()
  if (!orgId) return { error: 'No active organization' }

  try {
    const { data: userData } = await supabase.auth.getUser()
    const userId = userData.user?.id ?? null

    const [catalogRes, connsRes, gmailRes, mcpClientsRes, mcpServersRes, aiRunRes] = await Promise.all([
      supabase.from('integrations').select('key, name, category, description, docs_url'),
      supabase
        .from('integration_connections')
        .select('integration_key, status, display_name, last_health_check_at, connected_at, last_error, config')
        .eq('organization_id', orgId),
      userId
        ? supabase
            .from('email_connections')
            .select('status, email_address, last_used_at, last_refreshed_at, last_error')
            .eq('organization_id', orgId)
            .eq('user_id', userId)
            .eq('provider', 'gmail')
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      supabase.from('mcp_clients').select('id, enabled').eq('organization_id', orgId),
      supabase.from('mcp_servers').select('id, enabled, status').eq('organization_id', orgId),
      supabase
        .from('ai_runs')
        .select('model, finished_at')
        .eq('organization_id', orgId)
        .eq('status', 'succeeded')
        .order('finished_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])

    const catalog = new Map((catalogRes.data ?? []).map((r) => [r.key, r]))
    const connByKey = new Map((connsRes.data ?? []).map((c) => [c.integration_key, c]))

    // 1. Gmail (per-user OAuth)
    const gmail = gmailRes.error ? null : gmailRes.data
    const gmailRow: IntegrationRow = {
      id: 'live-gmail',
      name: 'Gmail',
      category: 'Communication',
      description: 'Send attorney-approved case emails directly from your own Google mailbox with attachments.',
      status: mapConnectionStatus(gmail?.status),
      last_synced: gmail?.last_used_at ?? gmail?.last_refreshed_at ?? null,
      config_note:
        gmail?.status === 'connected'
          ? `Connected as ${gmail.email_address ?? 'your Gmail account'}.`
          : gmail?.last_error ?? 'Connect your Google account on the Gmail tab to send approved emails.',
    }

    // 2. Salesforce (org-wide CRM)
    const sfCat = catalog.get('salesforce')
    const sfConn = connByKey.get('salesforce')
    const sfCfg = (sfConn?.config ?? {}) as { connected_as?: string }
    const salesforceRow: IntegrationRow = {
      id: 'live-salesforce',
      name: sfCat?.name ?? 'Salesforce',
      category: sfCat?.category ?? 'CRM',
      description: sfCat?.description ?? 'Accounts, contacts and leads through the official Salesforce API (OAuth 2.0).',
      status: mapConnectionStatus(sfConn?.status),
      last_synced: sfConn?.last_health_check_at ?? sfConn?.connected_at ?? null,
      config_note:
        sfConn?.status === 'connected'
          ? `Connected${sfCfg.connected_as ? ` as ${sfCfg.connected_as}` : ''}. Health checked every 15 minutes.`
          : sfConn?.last_error ?? 'Connect via External Client App and OAuth on the Salesforce tab.',
    }

    // 3. MCP Connector
    const activeClients = (mcpClientsRes.error ? [] : (mcpClientsRes.data ?? [])).filter((c) => c.enabled).length
    const activeServers = (mcpServersRes.error ? [] : (mcpServersRes.data ?? [])).filter(
      (s) => s.enabled && s.status === 'connected',
    ).length
    const mcpRow: IntegrationRow = {
      id: 'live-mcp',
      name: 'MCP Connector',
      category: 'AI & Protocol',
      description: 'Expose LawFirm OS over Streamable HTTP MCP URL so Claude, ChatGPT, and external AI clients can connect.',
      status: activeClients > 0 || activeServers > 0 ? 'connected' : 'not_connected',
      last_synced: null,
      config_note:
        activeClients > 0 || activeServers > 0
          ? `${activeClients} approved client${activeClients === 1 ? '' : 's'} · ${activeServers} external server${activeServers === 1 ? '' : 's'} active.`
          : 'Copy the Workspace MCP Server URL below and approve clients on the MCP tab.',
    }

    // 4. NetDocuments
    const ndCat = catalog.get('netdocuments')
    const ndConn = connByKey.get('netdocuments')
    const ndCfg = (ndConn?.config ?? {}) as { region?: string; cabinet_id?: string; mode?: string }
    const netDocumentsRow: IntegrationRow = {
      id: 'live-netdocuments',
      name: ndCat?.name ?? 'NetDocuments',
      category: ndCat?.category ?? 'Document Management',
      description: ndCat?.description ?? 'Authoritative document repository with per-user OAuth and ethical walls.',
      status: mapConnectionStatus(ndConn?.status),
      last_synced: ndConn?.last_health_check_at ?? ndConn?.connected_at ?? null,
      config_note:
        ndConn?.status === 'connected'
          ? 'Connected with per-user OAuth.'
          : ndCfg.mode
            ? `Setup saved (${ndCfg.mode}${ndCfg.region ? `, ${ndCfg.region}` : ''}). Complete OAuth credentials to connect.`
            : ndConn?.last_error ?? 'Connect via ndConnect (MCP) or NetDocuments REST OAuth credentials.',
    }

    // 5. Other external workspace tools (available to connect via OAuth or MCP once credentials are provided)
    const optionalTools: IntegrationRow[] = [
      {
        id: 'live-slack',
        name: 'Slack',
        category: 'Communication',
        description: 'Send matter updates, approval alerts, and intake notifications to firm Slack channels.',
        status: 'not_connected',
        last_synced: null,
        config_note: 'Connect via Slack OAuth credentials or an external Slack MCP server.',
      },
      {
        id: 'live-google-drive',
        name: 'Google Drive',
        category: 'Cloud Storage',
        description: 'Import client evidence folders, repair PDFs, and discovery packets from Google Drive.',
        status: 'not_connected',
        last_synced: null,
        config_note: 'Connect via Google Drive OAuth or an external Drive MCP server.',
      },
      {
        id: 'live-microsoft-365',
        name: 'Microsoft 365',
        category: 'Productivity',
        description: 'Sync firm Outlook mail, SharePoint documents, and Microsoft Teams notifications.',
        status: 'not_connected',
        last_synced: null,
        config_note: 'Connect via Microsoft Entra ID (Graph API) OAuth credentials.',
      },
      {
        id: 'live-calendar',
        name: 'Calendar',
        category: 'Scheduling',
        description: 'Sync court deadlines, client consultations, and statute reminders with Google or Outlook Calendar.',
        status: 'not_connected',
        last_synced: null,
        config_note: 'Connect via Calendar OAuth or an external Calendar MCP server.',
      },
      {
        id: 'live-legal-research',
        name: 'Legal Research Provider',
        category: 'Legal Research',
        description: 'Connect authoritative case law and statutory databases (Westlaw, LexisNexis, or CourtListener).',
        status: 'not_connected',
        last_synced: null,
        config_note: 'Connect via API credentials or an external Legal Research MCP server.',
      },
    ]

    // 6. Core platform services (server-side)
    const lastRun = aiRunRes.error ? null : aiRunRes.data
    const aiRow: IntegrationRow = {
      id: 'live-ai',
      name: 'AI Model Provider',
      category: 'AI Engine',
      description: 'Anthropic Claude via Supabase Edge Functions with RLS-scoped matter tools and structured outputs.',
      status: 'connected',
      last_synced: lastRun?.finished_at ?? null,
      config_note: lastRun?.model
        ? `Active server-side (${lastRun.model}). API keys stay in Edge Function Secrets.`
        : 'Configured server-side via Supabase Edge Function Secrets.',
    }

    const storageRow: IntegrationRow = {
      id: 'live-storage',
      name: 'Document Storage',
      category: 'Storage & RAG',
      description: 'Private matter document storage with PDF/DOCX extraction and pgvector semantic search.',
      status: 'connected',
      last_synced: null,
      config_note: 'Private legal-documents bucket enforced by RLS.',
    }

    return {
      rows: [gmailRow, salesforceRow, mcpRow, netDocumentsRow, ...optionalTools, aiRow, storageRow],
    }
  } catch (e) {
    return { error: friendlyError(e) }
  }
}

export async function saveNetDocumentsDraftConfig(config: {
  mode: 'ndconnect' | 'rest'
  region: string
  cabinetId: string
}): Promise<{ ok: true } | { error: string }> {
  if (!supabase) return { error: 'Supabase is not configured' }
  const orgId = dataOrganization()
  if (!orgId) return { error: 'No active organization' }

  const payload = {
    mode: config.mode,
    region: config.region.trim(),
    cabinet_id: config.cabinetId.trim(),
  }

  const { data: existing, error: selErr } = await supabase
    .from('integration_connections')
    .select('id')
    .eq('organization_id', orgId)
    .eq('integration_key', 'netdocuments')
    .is('user_id', null)
    .maybeSingle()

  if (selErr) return { error: friendlyError(selErr) }

  if (existing) {
    const { error } = await supabase
      .from('integration_connections')
      .update({ config: payload, display_name: 'NetDocuments' })
      .eq('id', existing.id)
    return error ? { error: friendlyError(error) } : { ok: true }
  }

  const { error } = await supabase.from('integration_connections').insert({
    organization_id: orgId,
    integration_key: 'netdocuments',
    display_name: 'NetDocuments',
    config: payload,
  })
  return error ? { error: friendlyError(error) } : { ok: true }
}

export async function updateIntegration(): Promise<{ error: string }> {
  return { error: 'Live integration states come from their OAuth or server configuration tabs.' }
}
