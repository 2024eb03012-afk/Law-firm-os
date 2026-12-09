// gmail-oauth-callback: Google redirects here after consent.
//
// GET ?state&code   (no Supabase session: the person is identified by the
// single-use state created by gmail-oauth-start). It checks the state (CSRF),
// exchanges the code with the PKCE verifier, checks that gmail.send was
// granted and the ID token (issuer, audience, nonce, verified email), stores
// the refresh token encrypted, and redirects back to the app with
// ?gmail=connected or ?gmail=error&reason=...
import { exchangeCode, GoogleError, grantedScopes, hasSendScope, readIdToken, revokeToken } from '../_shared/gmail/google.ts'
import { logEvent, permissionsOf, saveConnection } from '../_shared/gmail/pg.ts'
import { allowedOrigins, gmailConfig, googleFetch, sql } from '../_shared/gmail/http.ts'

const back = (returnTo: string, params: Record<string, string>) =>
  new Response(null, { status: 303, headers: { Location: `${returnTo}?${new URLSearchParams(params)}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })

async function callback(url: URL): Promise<Response> {
  const fallback = `${allowedOrigins[0]}/integrations/gmail`
  const state = url.searchParams.get('state') ?? ''
  const code = url.searchParams.get('code') ?? ''
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(state)) return back(fallback, { gmail: 'error', reason: 'The sign-in link was not valid. Start again.' })

  const [st] = await sql!<Array<{ organization_id: string; user_id: string; code_verifier: string; nonce: string; return_to: string; expired: boolean }>>`
    delete from private.gmail_oauth_states where state = ${state}
    returning organization_id, user_id, code_verifier, nonce, return_to, expires_at < now() as expired`
  if (!st) return back(fallback, { gmail: 'error', reason: 'This sign-in was already used or has expired. Start again.' })
  if (st.expired) return back(st.return_to, { gmail: 'error', reason: 'The sign-in took too long. Start again.' })

  const started = Date.now()
  const fail = async (reason: string, httpStatus: number | null = null) => {
    await logEvent(sql!, { organizationId: st.organization_id, userId: st.user_id, event: 'connect_failed', status: 'failed', error: reason, httpStatus, started })
    return back(st.return_to, { gmail: 'error', reason })
  }
  const googleError = url.searchParams.get('error')
  if (googleError) return await fail(googleError === 'access_denied' ? 'Google access was not granted.' : `Google returned ${googleError.slice(0, 100)}.`)
  if (!code) return await fail('Google did not return an authorization code.')

  const perms = await permissionsOf(sql!, st.user_id, st.organization_id)
  if (!perms.member || !perms.emailSend) return await fail('You no longer have permission to connect Gmail.')
  const cfg = await gmailConfig()
  if (!cfg) return await fail('Gmail is not configured on the server.')

  try {
    const token = await exchangeCode(googleFetch, { clientId: cfg.clientId, clientSecret: cfg.clientSecret, redirectUri: cfg.redirectUri, code, verifier: st.code_verifier })
    const identity = readIdToken(token.id_token, { clientId: cfg.clientId, nonce: st.nonce })
    if (!hasSendScope(token.scope)) {
      await revokeToken(googleFetch, token.refresh_token ?? token.access_token)
      return await fail('Permission to send email was not granted. Connect again and allow "Send email on your behalf".')
    }
    if (!token.refresh_token) return await fail('Google did not issue a refresh token. Remove LawFirm OS from your Google account permissions and connect again.')
    const conn = await saveConnection(sql!, cfg, {
      organizationId: st.organization_id, userId: st.user_id, email: identity.email, subject: identity.sub,
      scopes: grantedScopes(token.scope), refreshToken: token.refresh_token,
    })
    await logEvent(sql!, { organizationId: st.organization_id, userId: st.user_id, connectionId: conn.id, event: 'connected', status: 'succeeded', started,
                           details: { scopes: grantedScopes(token.scope) } })
    return back(st.return_to, { gmail: 'connected' })
  } catch (err) {
    const reason = err instanceof GoogleError ? err.message : 'The Gmail connection could not be completed.'
    return await fail(reason, err instanceof GoogleError ? err.status || null : null)
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url)
  if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 })
  if (!sql) return new Response('Gmail environment is incomplete', { status: 500 })
  try {
    return await callback(url)
  } catch (err) {
    console.error('gmail callback failed', err instanceof Error ? err.message : err)
    return back(`${allowedOrigins[0]}/integrations/gmail`, { gmail: 'error', reason: 'The Gmail connection could not be completed.' })
  }
})
