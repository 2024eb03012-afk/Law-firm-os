// gmail-oauth-start: begins Google OAuth 2.0 (authorization code flow with
// PKCE and offline access) for the signed-in member's own Gmail.
//
// POST { organizationId, returnTo }          -> { url } to open in the browser
// POST { organizationId, check: true }       -> { configured, redirectUri, scopes }
//
// Requires email.send in the organization. The state, PKCE verifier and nonce
// are kept server-side for 10 minutes and deleted on first use.
import { authorizeUrl, GMAIL_SCOPES, pkceChallenge, randomToken } from '../_shared/gmail/google.ts'
import { logEvent, permissionsOf } from '../_shared/gmail/pg.ts'
import { REDIRECT_URI, UUID, authenticate, gmailConfig, json, safeReturnTo, serve, sql } from '../_shared/gmail/http.ts'

serve('gmail-oauth-start', async (req) => {
  const auth = await authenticate(req)
  if (auth instanceof Response) return auth
  const { userId, body } = auth
  const organizationId = String(body.organizationId ?? '')
  if (!UUID.test(organizationId)) return json(req, 400, { error: 'organizationId is required' })

  const perms = await permissionsOf(sql!, userId, organizationId)
  if (!perms.member || !perms.emailSend) {
    await logEvent(sql!, { organizationId, userId, event: 'oauth_started', status: 'denied', error: 'Permission denied' }).catch(() => {})
    return json(req, 403, { error: 'You do not have permission to connect Gmail' })
  }
  const cfg = await gmailConfig()
  if (body.check === true) {
    return json(req, 200, { configured: Boolean(cfg), redirectUri: REDIRECT_URI, scopes: GMAIL_SCOPES })
  }
  if (!cfg) return json(req, 503, { error: 'Gmail is not configured yet. An administrator must add the Google OAuth client to the server.' })

  const state = randomToken(32)
  const verifier = randomToken(48)
  const nonce = randomToken(24)
  await sql!`delete from private.gmail_oauth_states where user_id = ${userId} or expires_at < now()`
  await sql!`insert into private.gmail_oauth_states (state, organization_id, user_id, code_verifier, nonce, return_to)
             values (${state}, ${organizationId}, ${userId}, ${verifier}, ${nonce}, ${safeReturnTo(body.returnTo)})`
  await logEvent(sql!, { organizationId, userId, event: 'oauth_started', status: 'succeeded' })
  const url = authorizeUrl({ clientId: cfg.clientId, redirectUri: cfg.redirectUri, state, challenge: await pkceChallenge(verifier), nonce })
  return json(req, 200, { url })
})
