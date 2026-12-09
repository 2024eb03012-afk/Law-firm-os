// knowledge-import-url: adds a web link to the Company Knowledge Base.
//
// POST { organizationId, url, title?, category? } -> { documentId, title, kind }
//
// The server fetches the link safely (see _shared/knowledge/link.ts). Web
// pages and text become the document's text; PDF and DOCX files are stored in
// the private firm-knowledge bucket. Everything is written with the caller's
// own session, so the database and storage rules (knowledge.manage) decide
// whether it is allowed. The browser then runs ingest-document, which makes
// the entry searchable by the AI.
import { createClient } from '@supabase/supabase-js'
import { parseOrigins } from '../_shared/ai/schema.ts'
import { LinkError, fetchLink, htmlToText, linkKind } from '../_shared/knowledge/link.ts'

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const allowedOrigins = parseOrigins(Deno.env.get('AI_ALLOWED_ORIGINS') ?? Deno.env.get('INVITE_REDIRECT_ORIGINS'))
const MAX_TEXT = 500_000

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0]!,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } })

function publishableKey(): string | undefined {
  const raw = Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')
  if (raw) {
    try { const p = JSON.parse(raw) as Record<string, string>; if (p.default) return p.default } catch { /* fall through */ }
  }
  return Deno.env.get('SUPABASE_ANON_KEY') ?? undefined
}

const resolve = typeof (Deno as unknown as { resolveDns?: unknown }).resolveDns === 'function'
  ? async (host: string) => {
      const d = Deno as unknown as { resolveDns(h: string, t: 'A' | 'AAAA'): Promise<string[]> }
      const [a, aaaa] = await Promise.all([d.resolveDns(host, 'A').catch(() => []), d.resolveDns(host, 'AAAA').catch(() => [])])
      return [...a, ...aaaa]
    }
  : undefined

const CATEGORIES = new Set(['Laws & regulations', 'Firm policies', 'Guidelines', 'Templates & forms', 'Practice notes', 'Other'])

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') return json(req, 405, { error: 'Method not allowed' })
  const publishable = publishableKey()
  if (!SUPABASE_URL || !publishable) return json(req, 500, { error: 'Knowledge base environment is incomplete' })

  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return json(req, 401, { error: 'Sign in first' })
  const caller = createClient(SUPABASE_URL, publishable, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
  const { data: who, error: whoErr } = await caller.auth.getUser(token)
  if (whoErr || !who?.user) return json(req, 401, { error: 'Your session has expired. Sign in again.' })

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return json(req, 400, { error: 'Request body must be JSON' }) }
  const organizationId = String(body.organizationId ?? '')
  const rawUrl = String(body.url ?? '')
  const category = CATEGORIES.has(String(body.category)) ? String(body.category) : 'Other'
  const givenTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 300) : ''
  if (!UUID.test(organizationId)) return json(req, 400, { error: 'organizationId is required' })
  if (!rawUrl || rawUrl.length > 2000) return json(req, 400, { error: 'Enter a link' })

  // Quick check before fetching anything; the real checks are the RLS rules on every write below.
  const { data: member } = await caller.from('organization_members').select('role').eq('organization_id', organizationId).eq('user_id', who.user.id).eq('status', 'active').maybeSingle()
  if (!member) return json(req, 403, { error: 'You are not a member of this organization' })
  if (member.role !== 'owner' && member.role !== 'admin') {
    const { data: perm } = await caller.from('role_permissions').select('permission').eq('organization_id', organizationId).eq('role', member.role).eq('permission', 'knowledge.manage').maybeSingle()
    if (!perm) return json(req, 403, { error: 'You do not have permission to add to the knowledge base' })
  }

  try {
    const fetched = await fetchLink(rawUrl, (u, init) => fetch(u, init), resolve)
    const kind = linkKind(fetched.contentType, fetched.url)
    if (!kind) return json(req, 415, { error: `This link returns ${fetched.contentType || 'an unknown type'}. Add web pages, PDF, DOCX or text links.` })
    const host = new URL(fetched.url).hostname

    if (kind === 'html' || kind === 'text') {
      const raw = new TextDecoder().decode(fetched.bytes)
      const page = kind === 'html' ? htmlToText(raw) : { title: null, text: raw.trim() }
      if (page.text.length < 40) return json(req, 422, { error: 'No readable text was found at this link (it may need a sign-in or JavaScript).' })
      const title = givenTitle || page.title || host
      const { data: doc, error } = await caller.from('documents').insert({
        organization_id: organizationId, case_id: null, kind: 'knowledge', source: 'link', source_url: fetched.url,
        title, category, content: page.text.slice(0, MAX_TEXT), mime_type: 'text/plain', size_bytes: fetched.bytes.length, status: 'uploaded',
      }).select('id').single()
      if (error || !doc) return json(req, 403, { error: error?.message ?? 'The link could not be saved' })
      return json(req, 200, { documentId: doc.id, title, kind, truncated: page.text.length > MAX_TEXT })
    }

    const ext = kind === 'pdf' ? 'pdf' : 'docx'
    const mime = kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    const baseName = decodeURIComponent(new URL(fetched.url).pathname.split('/').pop() || '').replace(/[^\w.\- ]+/g, '_').slice(0, 150) || `document.${ext}`
    const fileName = baseName.toLowerCase().endsWith(`.${ext}`) ? baseName : `${baseName}.${ext}`
    const path = `${organizationId}/${crypto.randomUUID()}-${fileName.replace(/\s+/g, '_')}`
    const up = await caller.storage.from('firm-knowledge').upload(path, fetched.bytes, { contentType: mime, upsert: false })
    if (up.error) return json(req, 403, { error: 'The file could not be stored (check your knowledge base permission)' })
    const title = givenTitle || fileName.replace(/\.(pdf|docx)$/i, '')
    const { data: doc, error } = await caller.from('documents').insert({
      organization_id: organizationId, case_id: null, kind: 'knowledge', source: 'link', source_url: fetched.url,
      title, category, file_name: fileName, mime_type: mime, size_bytes: fetched.bytes.length,
      storage_bucket: 'firm-knowledge', storage_path: path, status: 'uploaded',
    }).select('id').single()
    if (error || !doc) {
      await caller.storage.from('firm-knowledge').remove([path])
      return json(req, 403, { error: error?.message ?? 'The link could not be saved' })
    }
    return json(req, 200, { documentId: doc.id, title, kind })
  } catch (err) {
    if (err instanceof LinkError) return json(req, 422, { error: err.message })
    console.error('knowledge-import-url failed', err instanceof Error ? err.message : err)
    return json(req, 500, { error: 'The link could not be added' })
  }
})
