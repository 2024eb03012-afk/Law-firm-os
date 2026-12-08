// Document actions: re-run processing steps, set review status, change category, delete.
import { getWorkspaceUser } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = {
  documentId: number
  action?: 'reprocess' | 'extract_dates' | 'extract_entities' | 'summarize' | 'classify' | 'set_review_status' | 'delete'
  reviewStatus?: string
}

export default async function updateDocument(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const p = req.params
  const docId = Number(p.documentId)
  if (!docId) return { error: 'documentId is required' }
  const existing = await retoolDb.query<{ id: number; name: string; case_id: number; processing_status: string }>('SELECT id, name, case_id, processing_status FROM documents WHERE id = $1', [docId])
  if (!existing.data[0]) return { error: 'Document not found' }
  const doc = existing.data[0]
  const wsUser = await getWorkspaceUser(req.user)

  if (p.action === 'delete') {
    await retoolDb.query('DELETE FROM extracted_entities WHERE document_id = $1', [docId])
    await retoolDb.query('DELETE FROM documents WHERE id = $1', [docId])
    await logActivity(doc.case_id, wsUser.name, 'document.deleted', 'document', docId, `Deleted "${doc.name}"`)
    return { ok: true, deleted: true }
  }

  if (p.action === 'set_review_status') {
    if (!p.reviewStatus || !['pending', 'reviewed', 'flagged'].includes(p.reviewStatus)) return { error: 'reviewStatus must be pending, reviewed, or flagged' }
    await retoolDb.query('UPDATE documents SET review_status = $1 WHERE id = $2', [p.reviewStatus, docId])
    await logActivity(doc.case_id, wsUser.name, 'document.review', 'document', docId, `Review status set to ${p.reviewStatus} for "${doc.name}"`)
    return { ok: true, reviewStatus: p.reviewStatus }
  }

  // Processing actions — all simulated in the demo (no OCR/extraction service connected).
  const simulated: Record<string, { status: string; info: string; entityNote: string }> = {
    reprocess: { status: 'processed', info: 'SIMULATED re-processing complete. Full text extraction requires a connected OCR service; demo result only.', entityNote: 'Re-extracted: 2 dates, 1 party, 1 amount (simulated)' },
    extract_dates: { status: 'processed', info: 'SIMULATED date extraction: purchase/service dates identified from document metadata placeholders.', entityNote: 'Dates extracted (simulated)' },
    extract_entities: { status: 'processed', info: 'SIMULATED entity extraction: parties, vehicle identifiers, and amounts are demo placeholders.', entityNote: 'Entities extracted (simulated)' },
    summarize: { status: 'processed', info: 'SIMULATED summary: document discusses service events relevant to this case. A real summary requires a connected document AI service.', entityNote: 'Summary generated (simulated)' },
    classify: { status: 'processed', info: 'SIMULATED classification: Repair Orders (confidence 0.86). Confirm the category if incorrect.', entityNote: 'Classification updated (simulated)' },
  }
  const result = simulated[p.action ?? 'reprocess'] ?? simulated.reprocess

  await retoolDb.query('UPDATE documents SET processing_status = $1, extracted_info = $2 WHERE id = $3', [result.status, result.info, docId])
  await retoolDb.query('INSERT INTO extracted_entities (document_id, entity_type, entity_value, context, confidence) VALUES ($1,$2,$3,$4,$5)', [docId, 'processing_step', p.action ?? 'reprocess', result.entityNote, 0.8])
  await retoolDb.query('INSERT INTO ai_runs (case_id, run_type, agent_name, status, output_summary, model, simulated, tokens_used, cost_estimate) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [doc.case_id, 'document_summary', 'Document Processing Agent', 'completed', `${result.entityNote} for "${doc.name}"`, 'demo-simulated', true, 800, 0.0018])
  await retoolDb.query('INSERT INTO ai_usage (usage_date, agent_name, run_type, tokens_used, cost_estimate, model, case_id) VALUES (CURRENT_DATE,$1,$2,$3,$4,$5,$6)', ['Document Processing Agent', 'document_summary', 800, 0.0018, 'demo-simulated', doc.case_id])
  await logActivity(doc.case_id, wsUser.name, 'document.processed', 'document', docId, `${p.action ?? 'reprocess'} on "${doc.name}" (simulated)`)
  return { ok: true, simulated: true, processingStatus: result.status }
}
