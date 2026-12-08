// List saved drafts, optionally for one case.
export default async function listDrafts(req: { params: { caseId?: number } }) {
  const caseId = req.params?.caseId ? Number(req.params.caseId) : null
  const res = await retoolDb.query(
    `SELECT d.id, d.case_id, d.doc_type, d.title, d.status, d.created_by, d.created_at::text AS created_at,
       d.updated_at::text AS updated_at, LEFT(d.content, 160) AS preview, c.case_number
     FROM drafts d JOIN cases c ON c.id = d.case_id
     ${caseId ? 'WHERE d.case_id = $1' : ''}
     ORDER BY d.updated_at DESC LIMIT 50`, caseId ? [caseId] : [])
  return { rows: res.data }
}
