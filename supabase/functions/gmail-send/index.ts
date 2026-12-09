// gmail-send: sends approved case email through the author's own Gmail.
//
// POST { organizationId, communicationId, action: 'retry', confirmNotSent? }
//   Re-queues a failed email that still has its approval and sends it now.
//   Only the author may do this. When Gmail may already have sent it
//   (send_result_unknown), confirmNotSent must be true.
// POST { organizationId, communicationId, action: 'send' }
//   Sends an approved email now instead of waiting for the worker.
//
// Approved emails are also sent automatically by the agent-worker. Both use
// the same single-statement claim, so an email is never sent twice. The
// result is 'sent' only when Gmail returned a message id.
import { claimOne, permissionsOf, requeueForRetry, sendClaimed } from '../_shared/gmail/pg.ts'
import { UUID, authenticate, gmailConfig, googleFetch, json, serve, sql, storageDownloader } from '../_shared/gmail/http.ts'

serve('gmail-send', async (req) => {
  const auth = await authenticate(req)
  if (auth instanceof Response) return auth
  const { userId, body } = auth
  const organizationId = String(body.organizationId ?? '')
  const communicationId = String(body.communicationId ?? '')
  const action = String(body.action ?? 'send')
  if (!UUID.test(organizationId) || !UUID.test(communicationId)) return json(req, 400, { error: 'organizationId and communicationId are required' })
  if (action !== 'send' && action !== 'retry') return json(req, 400, { error: 'Unknown action' })

  const [m] = await sql!<Array<{ organization_id: string; case_id: string; created_by: string | null; status: string; send_via: string | null }>>`
    select organization_id, case_id, created_by, status, send_via from public.communications where id = ${communicationId}`
  if (!m || m.organization_id !== organizationId || m.send_via !== 'gmail') return json(req, 404, { error: 'Email not found' })
  if (m.created_by !== userId) return json(req, 403, { error: 'Only the person who wrote this email can send it from their Gmail' })
  const perms = await permissionsOf(sql!, userId, organizationId, m.case_id)
  if (!perms.member || !perms.emailSend || !perms.caseAccess) return json(req, 403, { error: 'You do not have permission to send email for this case' })

  const cfg = await gmailConfig()
  if (!cfg) return json(req, 503, { error: 'Gmail is not configured yet' })

  if (action === 'retry') {
    const r = await requeueForRetry(sql!, communicationId, userId, body.confirmNotSent === true)
    if (!r.ok) return json(req, r.status, { error: r.error })
  } else if (m.status !== 'approved') {
    return json(req, 409, { error: m.status === 'sent' ? 'This email was already sent' : 'Only approved emails can be sent' })
  }

  const job = await claimOne(sql!, communicationId)
  if (!job) {
    // Another sender (the worker) has it, or it is waiting for its retry time.
    const [now] = await sql!<Array<{ status: string; external_message_id: string | null; error: string | null }>>`
      select status, external_message_id, error from public.communications where id = ${communicationId}`
    return json(req, 202, { status: now?.status ?? 'unknown', messageId: now?.external_message_id ?? null, error: now?.error ?? null })
  }
  const result = await sendClaimed(sql!, cfg, googleFetch, storageDownloader(), job)
  const code = result.status === 'sent' ? 200 : result.status === 'retrying' ? 202 : 502
  return json(req, code, result)
})
