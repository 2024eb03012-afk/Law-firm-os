// Register an uploaded document and run demo processing (extraction is simulated).
import { getWorkspaceUser } from '../shared/rbac'
import { logActivity, recordUsage } from '../shared/caseContext'

type Params = { caseId: number; name: string; docType?: string; category?: string; fileSize?: number }

export const CATEGORIES = ['Repair Orders', 'Purchase Agreements', 'Warranty Documents', 'Client Correspondence', 'Inspection Reports', 'Evidence Photos', 'Other']

export default async function createDocument(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const p = req.params
  const caseId = Number(p.caseId)
  if (!caseId) return { error: 'Select a case before uploading' }
  if (!p.name || !p.name.trim()) return { error: 'Document name is required' }
  const category = p.category && CATEGORIES.includes(p.category) ? p.category : 'Other'

  const caseCheck = await retoolDb.query<{ case_number: string }>('SELECT case_number FROM cases WHERE id = $1', [caseId])
  if (!caseCheck.data[0]) return { error: 'Case not found' }

  const wsUser = await getWorkspaceUser(req.user)
  const ext = (p.name.split('.').pop() || '').toLowerCase()
  const docType = p.docType || (['pdf', 'docx', 'txt', 'csv', 'jpg', 'jpeg', 'png', 'zip'].includes(ext) ? (ext === 'jpg' || ext === 'jpeg' || ext === 'png' ? 'image' : ext) : 'pdf')

  // Demo processing pipeline: text extraction is NOT configured for real files,
  // so extraction results are simulated and labeled as such.
  const simulatedInfo = `SIMULATED extraction (no OCR service connected): "${p.name.trim()}" classified as ${category}. Demo entities extracted — dates, parties, and key figures shown for demonstration only.`
  const needsReview = docType === 'image' || docType === 'zip'

  const ins = await retoolDb.query<{ id: number }>(
    `INSERT INTO documents (case_id, name, doc_type, category, file_size, processing_status, extracted_info, review_status, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [caseId, p.name.trim(), docType, category, p.fileSize ?? null, needsReview ? 'needs_review' : 'processed', simulatedInfo, needsReview ? 'pending' : 'pending', wsUser.name])
  const docId = ins.data[0]!.id

  await retoolDb.query(
    'INSERT INTO extracted_entities (document_id, entity_type, entity_value, context, confidence) VALUES ($1,$2,$3,$4,$5)',
    [docId, 'document_type', category, 'Simulated classification', 0.82])
  await retoolDb.query(
    'INSERT INTO extracted_entities (document_id, entity_type, entity_value, context, confidence) VALUES ($1,$2,$3,$4,$5)',
    [docId, 'date', new Date().toISOString().slice(0, 10), 'Simulated upload date extraction', 0.74])

  await recordUsage('Document Processing Agent', 'document_summary', 1250, 'demo-simulated', caseId, 0.0028)
  await logActivity(caseId, wsUser.name, 'document.uploaded', 'document', docId, `Uploaded "${p.name.trim()}" (${category}); processing simulated in demo`)
  await retoolDb.query('UPDATE cases SET last_updated = NOW() WHERE id = $1', [caseId])

  return { ok: true, documentId: docId, simulated: true, processingStatus: needsReview ? 'needs_review' : 'processed' }
}
