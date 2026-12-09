// gmail-disconnect: revokes the Gmail grant at Google, deletes the stored
// token and marks the connection disconnected.
//
// POST { organizationId }            your own connection
// POST { organizationId, userId }    another member's (integrations.manage), e.g. when someone leaves
import { disconnect, getConnection, permissionsOf } from '../_shared/gmail/pg.ts'
import { UUID, authenticate, gmailConfig, googleFetch, json, serve, sql } from '../_shared/gmail/http.ts'

serve('gmail-disconnect', async (req) => {
  const auth = await authenticate(req)
  if (auth instanceof Response) return auth
  const { userId, body } = auth
  const organizationId = String(body.organizationId ?? '')
  if (!UUID.test(organizationId)) return json(req, 400, { error: 'organizationId is required' })
  const target = body.userId === undefined || body.userId === null ? userId : String(body.userId)
  if (!UUID.test(target)) return json(req, 400, { error: 'userId is not valid' })

  const perms = await permissionsOf(sql!, userId, organizationId)
  if (!perms.member) return json(req, 403, { error: 'You are not a member of this organization' })
  if (target !== userId && !perms.manage) return json(req, 403, { error: 'Only integration administrators can disconnect another member' })

  const conn = await getConnection(sql!, organizationId, target)
  if (!conn || conn.status === 'disconnected') return json(req, 200, { status: 'disconnected', revoked: false })
  const { revoked } = await disconnect(sql!, await gmailConfig(), conn, userId, googleFetch)
  return json(req, 200, { status: 'disconnected', revoked })
})
