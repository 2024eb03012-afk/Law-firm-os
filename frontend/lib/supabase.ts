// Browser Supabase client.
//
// Reads only the two public values Supabase designs for browsers: the project
// URL and the publishable (or legacy anon) key. Every request is still
// subject to Row Level Security; the key grants nothing by itself.
//
// If configuration is missing or unsafe, `supabase` is null and the app keeps
// running in local demo mode. Nothing throws at import time.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'

export type SupabaseConfigStatus =
  | { configured: true; url: string }
  | { configured: false; issues: string[] }

function decodeJwtRole(token: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const payload = JSON.parse(atob(parts[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { role?: unknown }
    return typeof payload.role === 'string' ? payload.role : null
  } catch {
    return null
  }
}

export function validateSupabaseConfig(url: string | undefined, key: string | undefined): SupabaseConfigStatus {
  const issues: string[] = []
  const trimmedUrl = url?.trim() ?? ''
  const trimmedKey = key?.trim() ?? ''

  if (!trimmedUrl) {
    issues.push('VITE_SUPABASE_URL is not set')
  } else {
    try {
      const parsed = new URL(trimmedUrl)
      const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
      if (parsed.protocol !== 'https:' && !local) issues.push('VITE_SUPABASE_URL must use https')
    } catch {
      issues.push('VITE_SUPABASE_URL is not a valid URL')
    }
  }

  if (!trimmedKey) {
    issues.push('VITE_SUPABASE_PUBLISHABLE_KEY is not set')
  } else if (trimmedKey.startsWith('sb_secret_') || decodeJwtRole(trimmedKey) === 'service_role') {
    // A secret key in a VITE_ variable is shipped to every visitor and
    // bypasses RLS. Refuse to use it, loudly.
    issues.push('VITE_SUPABASE_PUBLISHABLE_KEY holds a secret/service role key. Use the publishable key and rotate the secret key now.')
  }

  return issues.length ? { configured: false, issues } : { configured: true, url: trimmedUrl }
}

export const supabaseConfig: SupabaseConfigStatus = validateSupabaseConfig(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
)

export const supabase: SupabaseClient<Database> | null = supabaseConfig.configured
  ? createClient<Database>(supabaseConfig.url, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY!.trim(), {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true, // completes password-reset and magic links
        flowType: 'pkce',
      },
    })
  : null

if (!supabaseConfig.configured) {
  const secretKeyIssue = supabaseConfig.issues.some((i) => i.includes('secret'))
  const log = secretKeyIssue ? console.error : console.info
  log(`[supabase] Not connected; running in local demo mode. ${supabaseConfig.issues.join('; ')}.`)
}

export class SupabaseNotConfiguredError extends Error {
  constructor() {
    super('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (see .env.example).')
    this.name = 'SupabaseNotConfiguredError'
  }
}

/** The client, or a clear error when the app runs without Supabase. */
export function requireSupabase(): SupabaseClient<Database> {
  if (!supabase) throw new SupabaseNotConfiguredError()
  return supabase
}
