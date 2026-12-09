// RLS-scoped semantic retrieval over document_chunks via match_document_chunks.
import type { SupabaseClient } from '@supabase/supabase-js'
import { toPgVector, type Embedder } from './embed.ts'

export type RagCitation = {
  index: number
  documentId: string
  chunkId: string
  title: string
  chunkIndex: number
  pageFrom: number | null
  pageTo: number | null
  similarity: number
  excerpt: string
}

type MatchChunkRow = {
  chunk_id: string
  document_id: string
  case_id: string | null
  chunk_index: number
  content: string
  page_from: number | null
  page_to: number | null
  similarity: number
}

export function formatRagContext(citations: RagCitation[]): string {
  if (citations.length === 0) return ''
  return citations
    .map((c) => {
      const pageLabel =
        c.pageFrom !== null
          ? c.pageTo !== null && c.pageTo !== c.pageFrom
            ? `pp. ${c.pageFrom}-${c.pageTo}`
            : `p. ${c.pageFrom}`
          : `chunk ${c.chunkIndex + 1}`
      return `[S${c.index}] ${c.title} (${pageLabel}, similarity ${c.similarity.toFixed(2)}):\n${c.excerpt}`
    })
    .join('\n\n')
}

export async function retrieveRagCitations(opts: {
  callerClient: SupabaseClient
  embedder: Embedder | null
  query: string
  organizationId: string
  caseId?: string | null
  matchCount?: number
  minSimilarity?: number
}): Promise<RagCitation[]> {
  if (!opts.embedder || !opts.query.trim()) return []

  const vec = await opts.embedder.embed(opts.query.trim())
  const want = Math.min(Math.max(opts.matchCount ?? 6, 1), 20)
  // With a matter: that matter's documents plus the firm's Company Knowledge
  // Base (case_id null), never other matters. RLS still filters every row.
  const { data, error } = await opts.callerClient.rpc('match_document_chunks', {
    query_embedding: toPgVector(vec),
    match_count: opts.caseId ? Math.min(want * 4, 50) : want,
    org: opts.organizationId,
    filter_case: null,
  })
  if (error || !Array.isArray(data) || data.length === 0) return []

  const minSim = opts.minSimilarity ?? 0.2
  const rows = (data as MatchChunkRow[])
    .filter((r) => !opts.caseId || r.case_id === opts.caseId || r.case_id === null)
    .filter((r) => (r.similarity ?? 0) >= minSim)
    .slice(0, want)
  if (rows.length === 0) return []

  const docIds = [...new Set(rows.map((r) => r.document_id))]
  const { data: docs } = await opts.callerClient
    .from('documents')
    .select('id, title')
    .in('id', docIds)
  const titleMap = new Map((docs ?? []).map((d) => [d.id as string, String(d.title)]))

  return rows.map((r, idx) => ({
    index: idx + 1,
    documentId: r.document_id,
    chunkId: r.chunk_id,
    title: titleMap.get(r.document_id) ?? 'Document',
    chunkIndex: r.chunk_index,
    pageFrom: r.page_from,
    pageTo: r.page_to,
    similarity: Number((r.similarity ?? 0).toFixed(4)),
    excerpt: r.content,
  }))
}
