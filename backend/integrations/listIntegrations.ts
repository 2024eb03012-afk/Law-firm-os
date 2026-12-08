// Integration cards. A card only shows "connected" if it is genuinely configured
// and tested (only the managed AI provider is). Others are demo states.
export default async function listIntegrations() {
  const res = await retoolDb.query(
    'SELECT id, name, category, description, status, last_synced::text AS last_synced, config_note FROM integrations ORDER BY id ASC')
  return { rows: res.data, notice: 'Connection states are demo values. Only the AI Model Provider is actually configured for this workspace.' }
}
