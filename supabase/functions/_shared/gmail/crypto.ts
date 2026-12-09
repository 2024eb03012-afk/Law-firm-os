// Refresh-token encryption at rest: AES-256-GCM with a key that lives only in
// Edge Function Secrets (GMAIL_TOKEN_ENCRYPTION_KEY, 32 random bytes in
// base64). A database copy alone cannot reveal a token.
//
// Stored form: v1:<key id>:<iv>:<ciphertext+tag> (base64url). The connection id
// is bound as additional data, so a ciphertext copied onto another
// connection's row does not decrypt.
import { base64url, fromBase64url } from './google.ts'

export class TokenKeyError extends Error {}

export type TokenKey = { id: string; key: CryptoKey }

export async function importTokenKey(raw: string | undefined): Promise<TokenKey> {
  if (!raw) throw new TokenKeyError('GMAIL_TOKEN_ENCRYPTION_KEY is not set')
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = fromBase64url(raw.trim().replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))
  } catch {
    throw new TokenKeyError('GMAIL_TOKEN_ENCRYPTION_KEY must be base64')
  }
  if (bytes.length !== 32) throw new TokenKeyError('GMAIL_TOKEN_ENCRYPTION_KEY must be 32 bytes (base64)')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const id = Array.from(digest.slice(0, 4), (b) => b.toString(16).padStart(2, '0')).join('')
  const key = await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  return { id, key }
}

export async function encryptToken(k: TokenKey, connectionId: string, token: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(connectionId) }, k.key, new TextEncoder().encode(token)))
  return `v1:${k.id}:${base64url(iv)}:${base64url(ct)}`
}

export async function decryptToken(k: TokenKey, connectionId: string, stored: string): Promise<string> {
  const [v, keyId, iv, ct] = stored.split(':')
  if (v !== 'v1' || !keyId || !iv || !ct) throw new TokenKeyError('Stored token has an unknown format')
  if (keyId !== k.id) throw new TokenKeyError('Stored token was encrypted with a different key. Reconnect Gmail.')
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64url(iv), additionalData: new TextEncoder().encode(connectionId) }, k.key, fromBase64url(ct))
    return new TextDecoder().decode(pt)
  } catch {
    throw new TokenKeyError('Stored token could not be decrypted. Reconnect Gmail.')
  }
}
