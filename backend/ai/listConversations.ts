type Params = { caseId?: number }

export default async function listConversations(req: { params: Params }) {
  const caseId = req.params.caseId ? Number(req.params.caseId) : null
  const sql = caseId
    ? `SELECT c.id, c.case_id, c.title, c.created_at,
              cs.case_number, cs.client_name,
              MAX(m.created_at) AS last_message_at
         FROM conversations c
         LEFT JOIN cases cs ON cs.id = c.case_id
         LEFT JOIN messages m ON m.conversation_id = c.id
        WHERE c.case_id = $1
        GROUP BY c.id, cs.case_number, cs.client_name
        ORDER BY COALESCE(MAX(m.created_at), c.created_at) DESC
        LIMIT 30`
    : `SELECT c.id, c.case_id, c.title, c.created_at,
              cs.case_number, cs.client_name,
              MAX(m.created_at) AS last_message_at
         FROM conversations c
         LEFT JOIN cases cs ON cs.id = c.case_id
         LEFT JOIN messages m ON m.conversation_id = c.id
        GROUP BY c.id, cs.case_number, cs.client_name
        ORDER BY COALESCE(MAX(m.created_at), c.created_at) DESC
        LIMIT 30`
  const res = await retoolDb.query(sql, caseId ? [caseId] : [])
  return { rows: res.data }
}
