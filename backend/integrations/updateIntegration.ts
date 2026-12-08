// Update an integration's demo connection state. Produces no real connection.
import { getWorkspaceUser } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = { integrationId: number; status: 'not_connected' | 'demo' | 'connected' | 'error' }

export default async function updateIntegration(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const id = Number(req.params.integrationId)
  const status = req.params.status
  if (!id) return { error: 'integrationId is required' }
  if (!['not_connected', 'demo', 'connected', 'error'].includes(status)) return { error: 'Invalid status' }

  const existing = await retoolDb.query<{ name: string; status: string }>('SELECT name, status FROM integrations WHERE id = $1', [id])
  if (!existing.data[0]) return { error: 'Integration not found' }
  const integ = existing.data[0]

  // Guardrail: a demo toggle must never fake a real connection for services that
  // have no configured credentials in this workspace.
  const genuinelyConfigured = integ.name === 'AI Model Provider'
  if (status === 'connected' && !genuinelyConfigured) {
    return { error: `"${integ.name}" has no configured credentials. A card cannot show "connected" until the integration is configured and tested. Use "Demo" state instead.` }
  }

  const wsUser = await getWorkspaceUser(req.user)
  await retoolDb.query('UPDATE integrations SET status = $1, last_synced = CASE WHEN $2 THEN NOW() ELSE last_synced END WHERE id = $3', [status, status === 'connected', id])
  await logActivity(null, wsUser.name, 'integration.updated', 'integration', id, `"${integ.name}" state set to ${status} (demo)`)
  return { ok: true, name: integ.name, status }
}
