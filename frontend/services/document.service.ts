// Live Supabase document upload + RAG ingestion service.
// Uploads file bytes to the private legal-documents bucket, records the
// documents row via RLS, and invokes the ingest-document Edge Function.
import { supabase } from '../lib/supabase'
import { LEGAL_DOCUMENTS_BUCKET, documentStorageService, type ServiceResult } from './supabase.service'
import { friendlyError } from './team.service'

export type IngestResult = {
  ok: boolean
  documentId: string
  ingestStatus: 'embedded' | 'skipped' | 'failed'
  chunkCount: number
  pageCount: number
  method?: string
  embeddingModel?: string
}

async function functionErrorMessage(error: unknown): Promise<string> {
  const err = error as { message?: string; context?: Response }
  if (err?.context && typeof err.context.json === 'function') {
    try {
      const body = (await err.context.json()) as { error?: string }
      if (body?.error) return body.error
    } catch {
      // fall through
    }
  }
  return friendlyError(error)
}

export const documentService = {
  async uploadAndIngest(input: {
    organizationId: string
    caseId: string
    file: File
    title?: string
    category?: string
  }): Promise<ServiceResult<{ documentId: string; ingest: IngestResult | null }>> {
    if (!supabase) return { data: null, error: 'Supabase is not configured for this environment' }

    const upload = await documentStorageService.upload(input.organizationId, input.caseId, input.file)
    if (upload.error || !upload.data) {
      return { data: null, error: upload.error ?? 'Upload failed' }
    }

    const { data: doc, error: insertErr } = await supabase
      .from('documents')
      .insert({
        organization_id: input.organizationId,
        case_id: input.caseId,
        kind: 'upload',
        title: (input.title?.trim() || input.file.name).slice(0, 300),
        file_name: input.file.name.slice(0, 255),
        mime_type: input.file.type || null,
        size_bytes: input.file.size,
        storage_bucket: LEGAL_DOCUMENTS_BUCKET,
        storage_path: upload.data.path,
        source: 'upload',
        category: input.category || 'Other',
        status: 'uploaded',
      })
      .select('id')
      .single()

    if (insertErr || !doc) {
      // Clean up orphaned object if the DB row was rejected by RLS.
      await documentStorageService.remove(upload.data.path)
      return { data: null, error: friendlyError(insertErr) }
    }

    const ingest = await this.ingestDocument(doc.id)
    if (ingest.error) {
      return { data: { documentId: doc.id, ingest: null }, error: null }
    }
    return { data: { documentId: doc.id, ingest: ingest.data }, error: null }
  },

  /**
   * Extract, then embed in rounds: each request has a CPU-time limit, so the
   * function embeds only what fits and this keeps asking until it is done.
   * Progress is saved after every passage, so a cut-off round is retried.
   */
  async ingestDocument(
    documentId: string,
    onProgress?: (p: { done: number; total: number }) => void,
  ): Promise<ServiceResult<IngestResult>> {
    if (!supabase) return { data: null, error: 'Supabase is not configured for this environment' }
    const first = await supabase.functions.invoke('ingest-document', { body: { documentId } })
    if (first.error) return { data: null, error: await functionErrorMessage(first.error) }
    let result = first.data as Omit<IngestResult, 'ingestStatus'> & { ingestStatus: string; remaining?: number }
    const total = result.chunkCount ?? 0
    let failures = 0
    for (let round = 0; result.ingestStatus === 'processing' && round < 400; round++) {
      onProgress?.({ done: total - (result.remaining ?? total), total })
      const next = await supabase.functions.invoke('ingest-document', { body: { documentId, continue: true } })
      if (next.error) {
        // A round cut off by the platform still saved its progress; try again a few times.
        if (++failures >= 4) return { data: null, error: await functionErrorMessage(next.error) }
        await new Promise((r) => setTimeout(r, 800 * failures))
        continue
      }
      failures = 0
      result = { ...result, ...(next.data as object), chunkCount: total, pageCount: result.pageCount } as typeof result
    }
    if (result.ingestStatus === 'processing') return { data: null, error: 'Processing did not finish. Use “Process again”.' }
    onProgress?.({ done: total, total })
    return { data: result as unknown as IngestResult, error: null }
  },
}
