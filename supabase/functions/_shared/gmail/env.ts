// Gmail configuration from Edge Function Secrets, and storage access for
// attachments. Shared by the gmail-* functions and the agent-worker.
import { createClient } from '@supabase/supabase-js'
import { loadConfig, type GmailConfig } from './pg.ts'

export const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '')
export const REDIRECT_URI = Deno.env.get('GMAIL_REDIRECT_URI') || `${SUPABASE_URL}/functions/v1/gmail-oauth-callback`

export function envKey(jsonEnv: string, legacyEnv: string): string | undefined {
  const raw = Deno.env.get(jsonEnv)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>
      if (parsed.default) return parsed.default
    } catch { /* fall through */ }
  }
  return Deno.env.get(legacyEnv) ?? undefined
}

let configPromise: Promise<GmailConfig | null> | null = null
/** Null while GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET or GMAIL_TOKEN_ENCRYPTION_KEY is missing. */
export function gmailConfig(): Promise<GmailConfig | null> {
  configPromise ??= loadConfig((k) => Deno.env.get(k), REDIRECT_URI).catch((err) => {
    console.error('gmail configuration invalid', err instanceof Error ? err.message : err)
    configPromise = null
    return null
  })
  return configPromise
}

/** Storage download with the server key (attachments are private case documents). */
export function storageDownloader() {
  const secret = envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
  if (!secret) throw new Error('Storage key is not available')
  const admin = createClient(SUPABASE_URL, secret, { auth: { persistSession: false, autoRefreshToken: false } })
  return async (bucket: string, path: string): Promise<Uint8Array> => {
    const { data, error } = await admin.storage.from(bucket).download(path)
    if (error || !data) throw new Error('An attachment could not be read from storage')
    return new Uint8Array(await data.arrayBuffer())
  }
}

