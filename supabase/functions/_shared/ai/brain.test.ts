import test from 'node:test'
import assert from 'node:assert/strict'
import { chunkPages, estimateTokenCount } from './chunk.ts'
import { EMBEDDING_DIMENSIONS, toPgVector, type Embedder } from './embed.ts'
import { extractBasicEntities, extractDocumentPages } from './extract.ts'
import { formatRagContext, retrieveRagCitations } from './rag.ts'

test('chunkPages splits multi-page text with overlap and preserves page ranges', () => {
  const pages = [
    { page: 1, text: 'First page paragraph one. '.repeat(20) },
    { page: 2, text: 'Second page paragraph two. '.repeat(20) },
  ]
  const chunks = chunkPages(pages, { maxChars: 350, overlapChars: 60 })
  assert.ok(chunks.length >= 3)
  assert.equal(chunks[0]?.chunkIndex, 0)
  assert.equal(chunks[0]?.pageFrom, 1)
  assert.equal(chunks[chunks.length - 1]?.pageTo, 2)
  assert.ok(chunks.every((c) => c.tokenCount === estimateTokenCount(c.content)))
})

test('toPgVector validates dimensions and finite values', () => {
  const vec = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0))
  const formatted = toPgVector(vec)
  assert.ok(formatted.startsWith('[1,0,'))
  assert.ok(formatted.endsWith(']'))
  assert.throws(() => toPgVector([1, 2, 3]), /Expected 384-dimensional/)
  assert.throws(
    () => toPgVector(Array.from({ length: EMBEDDING_DIMENSIONS }, () => Number.NaN)),
    /non-finite/,
  )
})

test('extractDocumentPages handles plain text and extracts basic entities', async () => {
  const sample = 'Repair order dated 2026-04-12 for VIN 1HGCM82633A004352. Total invoice $1,425.50.'
  const res = await extractDocumentPages({
    bytes: new TextEncoder().encode(sample),
    mimeType: 'text/plain',
    fileName: 'repair.txt',
  })
  assert.equal(res.metadata.method, 'text')
  assert.equal(res.pages.length, 1)
  assert.deepEqual(res.metadata.vins, ['1HGCM82633A004352'])
  assert.deepEqual(res.metadata.dates, ['2026-04-12'])
  assert.deepEqual(res.metadata.amounts, ['$1,425.50'])
  assert.deepEqual(extractBasicEntities(sample).vins, ['1HGCM82633A004352'])
})

test('extractDocumentPages routes images through fallbackVision and rejects unknown types', async () => {
  let called = false
  const res = await extractDocumentPages({
    bytes: new Uint8Array([1, 2, 3, 4]),
    mimeType: 'image/png',
    fileName: 'scan.png',
    fallbackVision: async ({ mimeType, isPdf }) => {
      called = true
      assert.equal(mimeType, 'image/png')
      assert.equal(isPdf, false)
      return 'Odometer reading: 18,450 miles on 2026-05-01'
    },
  })
  assert.equal(called, true)
  assert.equal(res.metadata.method, 'claude_vision')
  assert.equal(res.pages[0]?.page, 1)

  await assert.rejects(
    () =>
      extractDocumentPages({
        bytes: new Uint8Array([1, 2]),
        mimeType: 'application/octet-stream',
        fileName: 'archive.bin',
      }),
    /Unsupported document type/,
  )
})

test('retrieveRagCitations calls match_document_chunks as caller and formats citations', async () => {
  const orgId = '11111111-1111-4111-8111-111111111111'
  const caseId = '22222222-2222-4222-8222-222222222222'
  const docId = '33333333-3333-4333-8333-333333333333'
  const chunkId = '44444444-4444-4444-8444-444444444444'
  const knowledgeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

  const fakeEmbedder: Embedder = {
    modelName: 'gte-small',
    async embed() {
      return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0))
    },
  }

  let rpcArgs: Record<string, unknown> | null = null
  const fakeClient = {
    async rpc(fn: string, args: Record<string, unknown>) {
      assert.equal(fn, 'match_document_chunks')
      rpcArgs = args
      return {
        data: [
          {
            chunk_id: chunkId,
            document_id: docId,
            case_id: caseId,
            chunk_index: 2,
            content: 'Transmission shudder occurred at 14,200 miles.',
            page_from: 3,
            page_to: 4,
            similarity: 0.8923,
          },
          {
            chunk_id: '55555555-5555-4555-8555-555555555555',
            document_id: docId,
            case_id: caseId,
            chunk_index: 9,
            content: 'Low similarity noise.',
            page_from: 10,
            page_to: 10,
            similarity: 0.05,
          },
          {
            // another matter the caller can read: never mixed into this matter's answer
            chunk_id: '66666666-6666-4666-8666-666666666666',
            document_id: '77777777-7777-4777-8777-777777777777',
            case_id: '88888888-8888-4888-8888-888888888888',
            chunk_index: 0,
            content: 'Other client file.',
            page_from: 1,
            page_to: 1,
            similarity: 0.95,
          },
          {
            // the firm's Company Knowledge Base (no case): included
            chunk_id: '99999999-9999-4999-8999-999999999999',
            document_id: knowledgeId,
            case_id: null,
            chunk_index: 0,
            content: 'Firm policy: send repair-history requests within 5 days of intake.',
            page_from: 1,
            page_to: 1,
            similarity: 0.7,
          },
        ],
        error: null,
      }
    },
    from(table: string) {
      assert.equal(table, 'documents')
      return {
        select() {
          return {
            async in(_col: string, ids: string[]) {
              assert.deepEqual(ids, [docId, knowledgeId])
              return { data: [{ id: docId, title: 'Dealer Repair Order #402' }, { id: knowledgeId, title: 'Intake policy' }], error: null }
            },
          }
        },
      }
    },
  }

  const citations = await retrieveRagCitations({
    callerClient: fakeClient as unknown as Parameters<typeof retrieveRagCitations>[0]['callerClient'],
    embedder: fakeEmbedder,
    query: 'transmission shudder mileage',
    organizationId: orgId,
    caseId,
  })

  assert.equal(rpcArgs?.org, orgId)
  assert.equal(rpcArgs?.filter_case, null, 'searched with firm knowledge, then narrowed to this matter')
  assert.equal(citations.length, 2)
  assert.equal(citations[1]?.title, 'Intake policy')
  assert.ok(!citations.some((c) => c.excerpt.includes('Other client file')), 'other matters are excluded')
  assert.equal(citations[0]?.title, 'Dealer Repair Order #402')
  assert.equal(citations[0]?.index, 1)

  const ctx = formatRagContext(citations)
  assert.match(ctx, /\[S1\] Dealer Repair Order #402 \(pp\. 3-4, similarity 0\.89\):/)
})
