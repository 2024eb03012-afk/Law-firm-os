// Approval Center listing with case and client context.
export default async function listApprovals(req: { params: { status?: string } }) {
  const status = req.params?.status && req.params.status !== 'all' ? req.params.status : null
  const res = await retoolDb.query(
    `SELECT a.id, a.item_name, a.item_type, a.case_id, a.created_by, a.agent_name, a.priority, a.status,
       a.preview, a.created_at::text AS created_at, a.resolved_at::text AS resolved_at, a.resolved_by, a.resolution_note,
       c.case_number, cl.name AS client_name
     FROM approvals a
     JOIN cases c ON c.id = a.case_id
     JOIN clients cl ON cl.id = c.client_id
     ${status ? 'WHERE a.status = $1' : ''}
     ORDER BY CASE a.priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, a.created_at DESC
     LIMIT 100`, status ? [status] : [])
  return { rows: res.data }
}
