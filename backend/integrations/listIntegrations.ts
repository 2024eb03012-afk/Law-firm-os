// Integration cards. A card only shows "connected" if it is genuinely configured
// and tested (only the managed AI provider is). Others are demo states.
const CORE_TOOLS = [
  {
    name: 'NetDocuments',
    category: 'Document Management',
    description: 'Authoritative legal document repository with per-user OAuth and ethical walls.',
    config_note: 'Requires NetDocuments OAuth client credentials and cabinet configuration.',
  },
  {
    name: 'Slack',
    category: 'Communication',
    description: 'Send matter updates, approval alerts, and intake notifications to firm Slack channels.',
    config_note: 'Requires Slack OAuth app credentials configured server-side before connecting.',
  },
  {
    name: 'MCP Connector',
    category: 'AI & Protocol',
    description: 'Expose LawFirm OS over Streamable HTTP MCP URL so Claude and external AI clients can connect.',
    config_note: 'Copy the Workspace MCP Server URL below to connect Claude or other MCP clients.',
  },
]

export default async function listIntegrations() {
  for (const tool of CORE_TOOLS) {
    const exists = await retoolDb.query<{ id: number }>(
      'SELECT id FROM integrations WHERE LOWER(name) = LOWER($1)',
      [tool.name],
    )
    if (!exists.data[0]) {
      await retoolDb.query(
        `INSERT INTO integrations (name, category, description, status, last_synced, config_note)
         VALUES ($1, $2, $3, 'not_connected', NULL, $4)`,
        [tool.name, tool.category, tool.description, tool.config_note],
      )
    }
  }

  const res = await retoolDb.query(
    `SELECT id, name, category, description, status, last_synced::text AS last_synced, config_note
     FROM integrations
     ORDER BY CASE name
       WHEN 'Email' THEN 1
       WHEN 'Google Drive' THEN 2
       WHEN 'Microsoft 365' THEN 3
       WHEN 'Calendar' THEN 4
       WHEN 'CRM' THEN 5
       WHEN 'NetDocuments' THEN 6
       WHEN 'Slack' THEN 7
       WHEN 'Document Storage' THEN 8
       WHEN 'AI Model Provider' THEN 9
       WHEN 'MCP Connector' THEN 10
       WHEN 'Legal Research Provider' THEN 11
       ELSE 100
     END, id ASC`,
  )
  return { rows: res.data, notice: 'Connection states are demo values. Only the AI Model Provider is actually configured for this workspace.' }
}
