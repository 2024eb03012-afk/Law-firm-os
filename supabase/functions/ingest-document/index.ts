// ingest-document: downloads a document from legal-documents (or reads draft text),
// extracts text (PDF/DOCX/text, or Claude PDF/Vision for scanned pages/images),
// chunks, embeds with Supabase built-in gte-small (384-d), and stores chunks
// in public.document_chunks for RLS-scoped pgvector search.
//
// Work is split across requests because each Edge Function request has a
// CPU-time limit and embedding runs inside the function:
//   POST { documentId }                  extract + save the passages (no embeddings yet)
//   POST { documentId, continue: true }  embed the next passages that fit the time budget
// The browser repeats `continue` until ingestStatus is 'embedded'. Each
// passage's embedding is saved as soon as it is made, so a request that is cut
// off still leaves progress behind; search ignores passages not yet embedded.
import { Buffer } from 'node:buffer'
import Anthropic from '@anthropic-ai/sdk'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { DEFAULT_ANTHROPIC_MODEL } from '../_shared/ai/anthropic.ts'
import { chunkPages } from '../_shared/ai/chunk.ts'
import { createSupabaseGteEmbedder, toPgVector } from '../_shared/ai/embed.ts'
import { extractDocumentPages } from '../_shared/ai/extract.ts'
import { RequestError, parseOrigins } from '../_shared/ai/schema.ts'

const allowedOrigins = parseOrigins(
  Deno.env.get('AI_ALLOWED_ORIGINS') ?? Deno.env.get('INVITE_REDIRECT_ORIGINS'),
)

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  })
}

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

const ingestSchema = z.object({
  documentId: z.string().uuid('documentId must be a UUID'),
  continue: z.boolean().optional(),
})

// Embedding is CPU-bound (~500 ms per chunk for gte-small on the hosted
// runtime, measured), and three in one request already trips the per-request
// CPU limit. So each round embeds at most two chunks, and only one when the
// first was slow (a cold model load).
const EMBED_BUDGET_MS = 600
const EMBED_MAX_PER_ROUND = 2

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function runClaudeVisionOcr(args: {
  bytes: Uint8Array
  mimeType: string
  isPdf: boolean
  apiKey: string | undefined
  model: string
}): Promise<string> {
  if (!args.apiKey) {
    throw new RequestError(503, 'Scanned document / image OCR requires ANTHROPIC_API_KEY')
  }
  const client = new Anthropic({ apiKey: args.apiKey })
  const base64 = Buffer.from(args.bytes).toString('base64')
  const contentBlock = args.isPdf
    ? {
        type: 'document' as const,
        source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: base64 },
      }
    : {
        type: 'image' as const,
        source: {
          type: 'base64' as const,
          media_type: args.mimeType as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif',
          data: base64,
        },
      }

  const msg = await client.messages.create({
    model: args.model,
    max_tokens: 4096,
    output_config: { effort: 'medium' },
    messages: [
      {
        role: 'user',
        content: [
          contentBlock,
          {
            type: 'text',
            text: 'Transcribe all visible text, dates, amounts, VINs, vehicle details, and headings from this legal document accurately in reading order. Do not invent or summarize.',
          },
        ],
      },
    ],
  })
  return msg.content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

type IngestDoc = { id: string; kind: string; status: string }
type Embedder = NonNullable<ReturnType<typeof createSupabaseGteEmbedder>>

/** Embed the next passages that fit the budget; mark the document embedded when none are left. */
// deno-lint-ignore no-explicit-any
async function embedPending(admin: SupabaseClient<any>, embedder: Embedder, doc: IngestDoc) {
  const started = Date.now()
  const { data: pending, error } = await admin
    .from('document_chunks')
    .select('id, content')
    .eq('document_id', doc.id)
    .is('embedding', null)
    .order('chunk_index')
    .limit(EMBED_MAX_PER_ROUND)
  if (error) throw new Error(error.message)

  let done = 0
  for (const ch of (pending ?? []) as Array<{ id: string; content: string }>) {
    if (done > 0 && Date.now() - started > EMBED_BUDGET_MS) break
    const vector = await embedder.embed(ch.content)
    const { error: upErr } = await admin
      .from('document_chunks')
      .update({ embedding: toPgVector(vector), embedding_model: embedder.modelName } as never)
      .eq('id', ch.id)
    if (upErr) throw new Error(upErr.message)
    done++
  }

  const { count, error: countErr } = await admin
    .from('document_chunks')
    .select('id', { count: 'exact', head: true })
    .eq('document_id', doc.id)
    .is('embedding', null)
  if (countErr) throw new Error(countErr.message)
  const remaining = count ?? 0
  if (remaining === 0) {
    const { count: total } = await admin.from('document_chunks').select('id', { count: 'exact', head: true }).eq('document_id', doc.id)
    if (!total) throw new RequestError(409, 'This document has no saved passages. Process it again from the start.')
    await admin
      .from('documents')
      .update({ ingest_status: 'embedded', ingest_error: null, ...(doc.kind === 'upload' ? { status: 'ready' } : {}) } as never)
      .eq('id', doc.id)
    return { ok: true, documentId: doc.id, ingestStatus: 'embedded', chunkCount: total, remaining: 0, embedded: done, embeddingModel: embedder.modelName }
  }
  return { ok: true, documentId: doc.id, ingestStatus: 'processing', remaining, embedded: done, embeddingModel: embedder.modelName }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(request) })
  if (request.method !== 'POST') return json(request, 405, { error: 'Method not allowed' })

  try {
    const url = Deno.env.get('SUPABASE_URL')
    const publishable = key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
    const secret = key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
    if (!url || !publishable || !secret) {
      throw new RequestError(500, 'Document ingestion environment is incomplete')
    }

    const authHeader = request.headers.get('Authorization') ?? ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    if (!token) throw new RequestError(401, 'Sign in to ingest documents')

    const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
    const callerClient = createClient(url, publishable, {
      ...options,
      global: { headers: { Authorization: `Bearer ${token}` } },
    })
    const { data: userData, error: userError } = await callerClient.auth.getUser(token)
    if (userError || !userData?.user) throw new RequestError(401, 'Your session has expired. Sign in again.')

    let body: unknown
    try {
      body = await request.json()
    } catch {
      throw new RequestError(400, 'Request body must be JSON')
    }
    const parsed = ingestSchema.safeParse(body)
    if (!parsed.success) {
      throw new RequestError(400, parsed.error.issues[0]?.message || 'Invalid request payload')
    }

    // Load document as caller (enforces RLS read access).
    const { data: doc, error: docErr } = await callerClient
      .from('documents')
      .select('id, organization_id, case_id, kind, title, file_name, mime_type, storage_bucket, storage_path, content, status')
      .eq('id', parsed.data.documentId)
      .maybeSingle()

    if (docErr || !doc) {
      throw new RequestError(404, 'Document not found or you do not have access to it')
    }

    // Verify the caller also has upload/edit permission on this document via RLS update.
    const { data: touchData, error: touchErr } = await callerClient
      .from('documents')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', doc.id)
      .select('id')
    if (touchErr || !touchData?.length) {
      throw new RequestError(403, 'You do not have permission to process this document')
    }

    const embedder = createSupabaseGteEmbedder()
    if (!embedder) {
      throw new RequestError(503, 'Built-in gte-small embedding runtime is unavailable in this environment')
    }

    const admin = createClient(url, secret, options)

    if (parsed.data.continue) {
      return json(request, 200, await embedPending(admin, embedder, doc))
    }

    // Mark processing via service role (required by guard_document_change).
    await admin
      .from('documents')
      .update({
        ingest_status: 'processing',
        ingest_error: null,
        ...(doc.kind === 'upload' && doc.status === 'uploaded' ? { status: 'processing' } : {}),
      })
      .eq('id', doc.id)

    try {
      let bytes: Uint8Array
      let mimeType = doc.mime_type
      let fileName = doc.file_name || doc.title

      if (doc.storage_bucket && doc.storage_path) {
        if (
          doc.storage_bucket === 'legal-documents' &&
          doc.case_id &&
          !doc.storage_path.startsWith(`${doc.organization_id}/${doc.case_id}/`)
        ) {
          throw new RequestError(400, 'Document storage path does not match organization and case')
        }
        const { data: blob, error: dlErr } = await admin.storage
          .from(doc.storage_bucket)
          .download(doc.storage_path)
        if (dlErr || !blob) {
          throw new Error(dlErr?.message || 'Could not download file from storage')
        }
        bytes = new Uint8Array(await blob.arrayBuffer())
        if (!mimeType && blob.type) mimeType = blob.type
      } else if (doc.content) {
        bytes = new TextEncoder().encode(doc.content)
        mimeType = 'text/plain'
        fileName = `${doc.title}.txt`
      } else {
        throw new RequestError(400, 'Document has neither a stored file nor text content')
      }

      const checksum = await sha256Hex(bytes)
      const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY')
      const model = Deno.env.get('ANTHROPIC_MODEL') || DEFAULT_ANTHROPIC_MODEL

      const extracted = await extractDocumentPages({
        bytes,
        mimeType,
        fileName,
        fallbackVision: (visionArgs) =>
          runClaudeVisionOcr({
            ...visionArgs,
            apiKey: anthropicKey,
            model,
          }),
      })

      const chunks = chunkPages(extracted.pages)
      if (chunks.length === 0) {
        // nothing readable any more: the previous index must not stay searchable
        await admin.from('document_chunks').delete().eq('document_id', doc.id)
        await admin
          .from('documents')
          .update({
            ingest_status: 'skipped',
            ingest_error: 'No extractable text found in document',
            page_count: extracted.metadata.pageCount,
            checksum_sha256: checksum,
            extracted: extracted.metadata,
            ...(doc.kind === 'upload' ? { status: 'ready' } : {}),
          })
          .eq('id', doc.id)

        return json(request, 200, {
          ok: true,
          documentId: doc.id,
          ingestStatus: 'skipped',
          chunkCount: 0,
          pageCount: extracted.metadata.pageCount,
        })
      }

      // Save the passages now; embeddings are added by `continue` requests.
      const rowsToInsert = chunks.map((ch) => ({
        organization_id: doc.organization_id,
        document_id: doc.id,
        case_id: doc.case_id,
        chunk_index: ch.chunkIndex,
        content: ch.content,
        token_count: ch.tokenCount,
        page_from: ch.pageFrom,
        page_to: ch.pageTo,
        embedding: null,
        embedding_model: null,
        metadata: { method: extracted.metadata.method },
      }))

      await admin.from('document_chunks').delete().eq('document_id', doc.id)
      const { error: chunkErr } = await admin.from('document_chunks').insert(rowsToInsert)
      if (chunkErr) throw new Error(chunkErr.message)

      await admin
        .from('documents')
        .update({
          ingest_status: 'processing',
          ingest_error: null,
          page_count: extracted.metadata.pageCount,
          checksum_sha256: checksum,
          extracted: extracted.metadata,
        })
        .eq('id', doc.id)

      return json(request, 200, {
        ok: true,
        documentId: doc.id,
        ingestStatus: 'processing',
        chunkCount: rowsToInsert.length,
        remaining: rowsToInsert.length,
        pageCount: extracted.metadata.pageCount,
        method: extracted.metadata.method,
        embeddingModel: embedder.modelName,
      })
    } catch (innerErr) {
      const msg = innerErr instanceof Error ? innerErr.message : 'Document ingestion failed'
      await admin
        .from('documents')
        .update({
          ingest_status: 'failed',
          ingest_error: msg.slice(0, 500),
          ...(doc.kind === 'upload' ? { status: 'failed' } : {}),
        })
        .eq('id', doc.id)
      throw innerErr
    }
  } catch (err) {
    if (err instanceof RequestError) return json(request, err.status, { error: err.message })
    console.error('ingest-document failed', err instanceof Error ? err.message : 'unknown error')
    return json(request, 500, { error: err instanceof Error ? err.message : 'Ingestion failed' })
  }
})
