// Save or submit a draft. Submitting routes the draft to the Approval Center —
// drafts are never sent or filed automatically.
import { getWorkspaceUser } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = {
  draftId?: number
  title?: string
  content: string
  caseId?: number
  docType?: string
  submitForApproval?: boolean
}

export default async function saveDraft(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const p = req.params
  if (!p.content || !p.content.trim()) return { error: 'Draft content is required' }
  const wsUser = await getWorkspaceUser(req.user)

  let draftId = p.draftId ? Number(p.draftId) : null
  let caseId = p.caseId ? Number(p.caseId) : null
  let docType = p.docType || 'Case Summary'
  let title = p.title || `${docType} draft`

  if (draftId) {
    const existing = await retoolDb.query<{ case_id: number; doc_type: string; title: string; status: string }>('SELECT case_id, doc_type, title, status FROM drafts WHERE id = $1', [draftId])
    if (!existing.data[0]) return { error: 'Draft not found' }
    caseId = existing.data[0].case_id
    docType = p.docType ?? existing.data[0].doc_type
    title = p.title ?? existing.data[0].title
    await retoolDb.query('UPDATE drafts SET title = $1, content = $2, status = $3, updated_at = NOW() WHERE id = $4', [title, p.content, p.submitForApproval ? 'pending_approval' : 'draft', draftId])
  } else {
    if (!caseId) return { error: 'caseId is required to save a new draft' }
    const ins = await retoolDb.query<{ id: number }>(
      'INSERT INTO drafts (case_id, doc_type, title, content, status, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [caseId, docType, title, p.content, p.submitForApproval ? 'pending_approval' : 'draft', wsUser.name])
    draftId = ins.data[0]!.id
  }

  if (p.submitForApproval) {
    await retoolDb.query(
      `INSERT INTO approvals (item_name, item_type, case_id, created_by, agent_name, priority, status, preview, content)
       VALUES ($1,'legal_draft',$2,$3,$4,$5,'pending',$6,$7)`,
      [`${docType} — ${title.replace(`${docType} — `, '')}`, caseId, wsUser.name, 'Document Generation Agent', 'medium',
        `${docType} draft awaiting attorney review. First 300 characters: ${p.content.slice(0, 300)}…`, p.content])
    await logActivity(caseId, wsUser.name, 'draft.submitted', 'draft', draftId!, `${docType} draft submitted for attorney approval`)
  } else {
    await logActivity(caseId ?? null, wsUser.name, 'draft.saved', 'draft', draftId!, `${docType} draft saved`)
  }
  if (caseId) await retoolDb.query('UPDATE cases SET last_updated = NOW() WHERE id = $1', [caseId])

  return { ok: true, draftId, status: p.submitForApproval ? 'pending_approval' : 'draft' }
}
