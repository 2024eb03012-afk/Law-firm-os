// Shared plumbing for the gmail-* Edge Functions: CORS, the database
// connection, the signed-in user, configuration and safe return URLs.
import { createClient } from '@supabase/supabase-js'
import postgres from 'postgres'
import { parseOrigins } from '../ai/schema.ts'
import { envKey, REDIRECT_URI, SUPABASE_URL } from './env.ts'
export { gmailConfig, storageDownloader, REDIRECT_URI, SUPABASE_URL } from './env.ts'

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const allowedOrigins = parseOrigins(Deno.env.get('AI_ALLOWED_ORIGINS') ?? Deno.env.get('INVITE_REDIRECT_ORIGINS'))
const dbUrl = Deno.env.get('SUPABASE_DB_URL')
export const sql = dbUrl ? postgres(dbUrl, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10 }) : null
export const googleFetch = (input: string, init?: RequestInit) => fetch(input, init)

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0]!,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

export const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

export type Authed = { userId: string; body: Record<string, unknown> }

/** Validates the caller's Supabase session and parses the JSON body; returns a Response on failure. */
export async function authenticate(req: Request): Promise<Authed | Response> {
  if (req.method !== 'POST') return json(req, 405, { error: 'Method not allowed' })
  if (!sql || !SUPABASE_URL) return json(req, 500, { error: 'Gmail environment is incomplete' })
  const publishable = envKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
  if (!publishable) return json(req, 500, { error: 'Gmail environment is incomplete' })
  const auth = req.headers.get('Authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!token) return json(req, 401, { error: 'Sign in first' })
  const client = createClient(SUPABASE_URL, publishable, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data?.user) return json(req, 401, { error: 'Your session has expired. Sign in again.' })
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json(req, 400, { error: 'Request body must be JSON' })
  }
  if (!body || typeof body !== 'object') return json(req, 400, { error: 'Request body must be JSON' })
  return { userId: data.user.id, body }
}

export function safeReturnTo(raw: unknown): string {
  try {
    const u = new URL(String(raw))
    if (allowedOrigins.includes(u.origin)) return `${u.origin}${u.pathname}`
  } catch { /* fall through */ }
  return `${allowedOrigins[0]}/integrations/gmail`
}

export function serve(name: string, handler: (req: Request) => Promise<Response>) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
    try {
      return await handler(req)
    } catch (err) {
      console.error(`${name} failed`, err instanceof Error ? err.message : err)
      return json(req, 500, { error: 'The Gmail request could not be completed' })
    }
  })
}
