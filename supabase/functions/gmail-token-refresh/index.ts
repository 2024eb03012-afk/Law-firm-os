// gmail-token-refresh: refreshes the signed-in member's Gmail access token to
// check the connection. Tokens never leave the server; only the status does.
//
// POST { organizationId } -> { status, emailAddress, lastRefreshedAt }
import { accessTokenFor, getConnection, NotConnected, permissionsOf } from '../_shared/gmail/pg.ts'
import { GoogleError } from '../_shared/gmail/google.ts'
import { UUID, authenticate, gmailConfig, googleFetch, json, serve, sql } from '../_shared/gmail/http.ts'

serve('gmail-token-refresh', async (req) => {
  const auth = await authenticate(req)
  if (auth instanceof Response) return auth
  const { userId, body } = auth
  const organizationId = String(body.organizationId ?? '')
  if (!UUID.test(organizationId)) return json(req, 400, { error: 'organizationId is required' })
  const perms = await permissionsOf(sql!, userId, organizationId)
  if (!perms.member) return json(req, 403, { error: 'You are not a member of this organization' })

  const cfg = await gmailConfig()
  if (!cfg) return json(req, 503, { error: 'Gmail is not configured yet' })
  const conn = await getConnection(sql!, organizationId, userId)
  if (!conn) return json(req, 404, { error: 'Gmail is not connected' })
  try {
    await accessTokenFor(sql!, cfg, conn, googleFetch, { logSuccess: true, actor: userId })
  } catch (err) {
    const fresh = await getConnection(sql!, organizationId, userId)
    if (err instanceof NotConnected) return json(req, 409, { error: err.message, status: fresh?.status ?? conn.status })
    if (err instanceof GoogleError) return json(req, 502, { error: err.message, status: fresh?.status ?? conn.status })
    throw err
  }
  const fresh = await getConnection(sql!, organizationId, userId)
  return json(req, 200, { status: fresh!.status, emailAddress: fresh!.email_address, lastRefreshedAt: fresh!.last_refreshed_at })
})
