// Google OAuth 2.0 and the Gmail API, with no dependencies (testable in Node).
//
// Authorization code flow with PKCE (S256) and offline access. The scopes are
// the minimum: openid + email (to know which mailbox was connected) and
// gmail.send (send only; no reading of the mailbox).
//
// Messages are sent with users.messages.send through the media upload
// endpoint (raw RFC 822, up to 35 MB). Gmail's answer is classified so the
// caller never reports a send that Gmail did not confirm:
//   sent       Gmail returned 200 with a message id
//   auth       401: refresh the access token and try once more
//   retryable  429 or a rate-limit 403: Gmail refused it; safe to retry later
//   unknown    5xx, timeout or network failure: it may or may not have gone
//              out, so it is never retried automatically
//   rejected   any other 4xx: Gmail refused it for good
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
export const GMAIL_SEND_URL = 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media'
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send'
export const GMAIL_SCOPES = ['openid', 'email', GMAIL_SEND_SCOPE] as const
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com'])

export class GoogleError extends Error {
  status: number
  code: string
  constructor(message: string, status: number, code: string) {
    super(message)
    this.name = 'GoogleError'
    this.status = status
    this.code = code
  }
}

export function base64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4))
  const out = new Uint8Array(new ArrayBuffer(b.length))
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out
}

export function randomToken(bytes = 48): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

export function authorizeUrl(p: { clientId: string; redirectUri: string; state: string; challenge: string; nonce: string; loginHint?: string }): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    scope: GMAIL_SCOPES.join(' '),
    state: p.state,
    nonce: p.nonce,
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    // consent every time, so Google always issues a refresh token (also on reconnect)
    prompt: 'consent select_account',
  })
  if (p.loginHint) q.set('login_hint', p.loginHint)
  return `${GOOGLE_AUTH_URL}?${q}`
}

export type TokenResponse = {
  access_token: string
  expires_in?: number
  refresh_token?: string
  scope?: string
  id_token?: string
  token_type?: string
}

async function tokenRequest(fetchFn: Fetch, body: Record<string, string>): Promise<TokenResponse> {
  let res: Response
  try {
    res = await fetchFn(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(body).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new GoogleError('Google could not be reached', 0, 'network')
  }
  const data = await res.json().catch(() => ({})) as Record<string, unknown>
  if (!res.ok || typeof data.access_token !== 'string') {
    const code = typeof data.error === 'string' ? data.error : 'token_error'
    const detail = typeof data.error_description === 'string' ? data.error_description : `Google returned ${res.status}`
    throw new GoogleError(code === 'invalid_grant' ? 'Google access was revoked or has expired. Reconnect Gmail.' : detail, res.status, code)
  }
  return data as unknown as TokenResponse
}

export function exchangeCode(fetchFn: Fetch, p: { clientId: string; clientSecret: string; redirectUri: string; code: string; verifier: string }) {
  return tokenRequest(fetchFn, {
    grant_type: 'authorization_code', code: p.code, client_id: p.clientId, client_secret: p.clientSecret,
    redirect_uri: p.redirectUri, code_verifier: p.verifier,
  })
}

export function refreshAccessToken(fetchFn: Fetch, p: { clientId: string; clientSecret: string; refreshToken: string }) {
  return tokenRequest(fetchFn, {
    grant_type: 'refresh_token', refresh_token: p.refreshToken, client_id: p.clientId, client_secret: p.clientSecret,
  })
}

/** Revoke at Google. Failure is reported but not fatal: the token is deleted on our side either way. */
export async function revokeToken(fetchFn: Fetch, token: string): Promise<boolean> {
  try {
    const res = await fetchFn(GOOGLE_REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
    return res.ok
  } catch {
    return false
  }
}

export function grantedScopes(scope: string | undefined): string[] {
  return (scope ?? '').split(/\s+/).filter(Boolean)
}

/** Google lets people untick scopes on the consent screen; sending needs gmail.send. */
export function hasSendScope(scope: string | undefined): boolean {
  return grantedScopes(scope).includes(GMAIL_SEND_SCOPE)
}

export type IdentityClaims = { sub: string; email: string }

/**
 * Read the ID token returned by the token endpoint. It came straight from
 * Google over TLS in exchange for our client secret, so (per OpenID Connect
 * Core 3.1.3.7) the signature check may be skipped; issuer, audience, expiry,
 * nonce and a verified email are still checked.
 */
export function readIdToken(idToken: string | undefined, p: { clientId: string; nonce: string; now?: number }): IdentityClaims {
  const parts = (idToken ?? '').split('.')
  if (parts.length !== 3) throw new GoogleError('Google did not return an identity token', 0, 'id_token')
  let claims: Record<string, unknown>
  try {
    claims = JSON.parse(new TextDecoder().decode(fromBase64url(parts[1]!)))
  } catch {
    throw new GoogleError('The identity token could not be read', 0, 'id_token')
  }
  const now = Math.floor((p.now ?? Date.now()) / 1000)
  if (!ISSUERS.has(String(claims.iss))) throw new GoogleError('The identity token has the wrong issuer', 0, 'id_token')
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!aud.includes(p.clientId)) throw new GoogleError('The identity token was not issued to this app', 0, 'id_token')
  if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw new GoogleError('The identity token has expired', 0, 'id_token')
  if (claims.nonce !== p.nonce) throw new GoogleError('The sign-in could not be verified. Start again.', 0, 'nonce')
  if (typeof claims.sub !== 'string' || typeof claims.email !== 'string') throw new GoogleError('Google did not share the account email', 0, 'id_token')
  if (claims.email_verified !== true && claims.email_verified !== 'true') throw new GoogleError('The Google account email is not verified', 0, 'id_token')
  return { sub: claims.sub, email: claims.email.toLowerCase() }
}

export type SendOutcome =
  | { kind: 'sent'; id: string; threadId: string | null }
  | { kind: 'auth' | 'retryable' | 'unknown' | 'rejected'; status: number; message: string }

export async function sendRaw(fetchFn: Fetch, accessToken: string, raw: Uint8Array<ArrayBuffer>): Promise<SendOutcome> {
  let res: Response
  try {
    res = await fetchFn(GMAIL_SEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'message/rfc822' },
      body: raw,
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    })
  } catch {
    return { kind: 'unknown', status: 0, message: 'Gmail did not answer. Check your Gmail Sent folder before retrying.' }
  }
  const data = await res.json().catch(() => null) as
    | { id?: unknown; threadId?: unknown; error?: { message?: string; errors?: Array<{ reason?: string }> } }
    | null
  if (res.ok) {
    if (data && typeof data.id === 'string' && data.id) {
      return { kind: 'sent', id: data.id, threadId: typeof data.threadId === 'string' ? data.threadId : null }
    }
    return { kind: 'unknown', status: res.status, message: 'Gmail answered without a message id. Check your Gmail Sent folder before retrying.' }
  }
  const message = (data?.error?.message ?? `Gmail returned ${res.status}`).slice(0, 500)
  const reasons = (data?.error?.errors ?? []).map((e) => e.reason ?? '')
  if (res.status === 401) return { kind: 'auth', status: 401, message }
  if (res.status === 429 || (res.status === 403 && reasons.some((r) => /rateLimitExceeded|userRateLimitExceeded/.test(r)))) {
    return { kind: 'retryable', status: res.status, message }
  }
  if (res.status >= 500) {
    return { kind: 'unknown', status: res.status, message: `Gmail had an error (${res.status}). Check your Gmail Sent folder before retrying.` }
  }
  return { kind: 'rejected', status: res.status, message }
}

/** Minutes to wait before retry number `attempt` (1-based). */
export function backoffMinutes(attempt: number): number {
  return Math.min(30, 2 ** Math.max(0, attempt - 1))
}
export const MAX_SEND_ATTEMPTS = 5
