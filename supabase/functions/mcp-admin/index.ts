// mcp-admin: server-side actions for administrators who manage external MCP
// servers (permission mcp.manage). The browser never sees a server token:
//
//   set_credentials   { serverId, token }  stores the token in Supabase Vault
//   clear_credentials { serverId }         deletes it
//   sync              { serverId }         connects, lists the server's tools and
//                                          records them (new tools start disabled)
//
// Rug-pull protection: when a server changes the description or input schema
// of a tool that is enabled, the tool is turned off until an administrator
// reviews and enables it again.
import { createClient } from '@supabase/supabase-js'
import postgres from 'postgres'
import { parseOrigins } from '../_shared/ai/schema.ts'
import { UnsafeUrlError, connectExternal, listExternalTools, type ExternalServer } from '../_shared/mcp/client.ts'

const allowedOrigins = parseOrigins(Deno.env.get('AI_ALLOWED_ORIGINS') ?? Deno.env.get('INVITE_REDIRECT_ORIGINS'))
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(req), 'Content-Type': 'application/json' } })

function key(jsonEnv: string, legacyEnv: string): string | undefined {
  const raw = Deno.env.get(jsonEnv)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>
      if (parsed.default) return parsed.default
    } catch {
      // fall through
    }
  }
  return Deno.env.get(legacyEnv) ?? undefined
}

const dbUrl = Deno.env.get('SUPABASE_DB_URL')
const sql = dbUrl ? postgres(dbUrl, { prepare: false, max: 2, idle_timeout: 20, connect_timeout: 10 }) : null

type ServerRow = ExternalServer & { organization_id: string }

/** Server-side writes: audit triggers see the administrator, guards treat it as the server. */
async function asServerFor(tx: postgres.TransactionSql, userId: string) {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'service_role' })}, true),
                  set_config('request.jwt.claim.sub', ${userId}, true)`
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  if (req.method !== 'POST') return json(req, 405, { error: 'Method not allowed' })

  const url = Deno.env.get('SUPABASE_URL')
  const publishable = key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
  if (!url || !publishable || !sql) return json(req, 500, { error: 'MCP admin environment is incomplete' })

  const auth = req.headers.get('Authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!token) return json(req, 401, { error: 'Sign in first' })
  const client = createClient(url, publishable, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
  const { data: userData, error: userError } = await client.auth.getUser(token)
  if (userError || !userData?.user) return json(req, 401, { error: 'Your session has expired. Sign in again.' })
  const userId = userData.user.id

  let body: { action?: string; serverId?: string; token?: string }
  try {
    body = await req.json()
  } catch {
    return json(req, 400, { error: 'Request body must be JSON' })
  }
  const serverId = String(body.serverId ?? '')
  if (!UUID.test(serverId)) return json(req, 400, { error: 'serverId is required' })

  try {
    // The server, and whether this administrator may manage MCP in its organization.
    const [server] = await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true),
                      set_config('request.jwt.claim.sub', ${userId}, true)`
      return await tx<Array<ServerRow & { can_manage: boolean }>>`
        select s.id, s.organization_id, s.name, s.url, s.transport, s.auth_type,
               private.has_permission(s.organization_id, 'mcp.manage') as can_manage
          from public.mcp_servers s where s.id = ${serverId}`
    })
    if (!server || !server.can_manage) return json(req, 403, { error: 'You do not have permission to manage this MCP server' })

    if (body.action === 'set_credentials') {
      const secret = typeof body.token === 'string' ? body.token.trim() : ''
      if (secret.length < 8 || secret.length > 8000) return json(req, 400, { error: 'Enter the token the server owner gave you' })
      await sql.begin(async (tx) => {
        await asServerFor(tx, userId)
        await tx`select private.set_mcp_server_secret(${server.id}, ${secret})`
      })
      return json(req, 200, { ok: true })
    }

    if (body.action === 'clear_credentials') {
      await sql.begin(async (tx) => {
        await asServerFor(tx, userId)
        await tx`delete from private.mcp_server_secrets where server_id = ${server.id}`
        await tx`update public.mcp_servers set credentials_set_at = null, status = 'pending_configuration' where id = ${server.id}`
      })
      return json(req, 200, { ok: true })
    }

    if (body.action === 'sync') {
      const [secret] = await sql`
        select d.decrypted_secret from private.mcp_server_secrets s
          join vault.decrypted_secrets d on d.id = s.vault_secret_id where s.server_id = ${server.id}`
      let tools
      try {
        const mcp = await connectExternal(server, (secret?.decrypted_secret as string | undefined) ?? null)
        try {
          tools = await listExternalTools(mcp)
        } finally {
          await mcp.close().catch(() => {})
        }
      } catch (err) {
        const msg = err instanceof UnsafeUrlError ? err.message : `Could not connect: ${err instanceof Error ? err.message : 'unknown error'}`
        await sql.begin(async (tx) => {
          await asServerFor(tx, userId)
          await tx`update public.mcp_servers set status = 'error', last_error = ${msg.slice(0, 500)}, last_error_at = now() where id = ${server.id}`
        })
        return json(req, 200, { ok: false, error: msg })
      }

      const summary = await sql.begin(async (tx) => {
        await asServerFor(tx, userId)
        const existing = await tx<Array<{ id: string; name: string; enabled: boolean; description: string | null; input_schema: unknown }>>`
          select id, name, enabled, description, input_schema from public.mcp_tools where server_id = ${server.id}`
        const byName = new Map(existing.map((t) => [t.name, t]))
        let added = 0, changedAndDisabled = 0, removed = 0
        for (const t of tools) {
          const old = byName.get(t.name)
          if (!old) {
            await tx`insert into public.mcp_tools (organization_id, server_id, name, description, input_schema, enabled, required_permission, risk_level)
                     values (${server.organization_id}, ${server.id}, ${t.name}, ${t.description}, ${tx.json(t.input_schema as never)}, false, 'ai.use', 'medium')`
            added++
          } else if (old.description !== t.description || !sameJson(old.input_schema, t.input_schema)) {
            await tx`update public.mcp_tools set description = ${t.description}, input_schema = ${tx.json(t.input_schema as never)},
                            enabled = false where id = ${old.id}`
            if (old.enabled) changedAndDisabled++
          }
          byName.delete(t.name)
        }
        for (const gone of byName.values()) {
          if (gone.enabled) {
            await tx`update public.mcp_tools set enabled = false where id = ${gone.id}`
            removed++
          }
        }
        await tx`update public.mcp_servers set status = 'connected', last_seen_at = now(), last_error = null, last_error_at = null
                  where id = ${server.id}`
        return { tools: tools.length, added, changedAndDisabled, removedAndDisabled: removed }
      })
      return json(req, 200, { ok: true, ...summary })
    }

    return json(req, 400, { error: 'Unknown action' })
  } catch (err) {
    console.error('mcp-admin failed', err instanceof Error ? err.message : err)
    return json(req, 500, { error: 'The request could not be completed' })
  }
})
