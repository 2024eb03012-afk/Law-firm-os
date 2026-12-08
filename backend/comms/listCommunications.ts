// Client communications list, optionally filtered by case.
export default async function listCommunications(req: { params: { caseId?: number; status?: string; search?: string } }) {
  const p = req.params || {}
  const where: string[] = []
  const params: unknown[] = []
  const add = (clause: string, ...values: unknown[]) => {
    const start = params.length
    params.push(...values)
    let i = start
    where.push(clause.replace(/\$\?/g, () => `$${++i}`))
  }
  if (p.caseId) add('m.case_id = $? ', p.caseId)
  if (p.status && p.status !== 'all') add('m.status = $? ', p.status)
  if (p.search) add('(m.subject ILIKE $? OR cl.name ILIKE $?) ', `%${p.search}%`, `%${p.search}%`)
  const whereSql = where.length ? `WHERE ${where.join('AND ').trimEnd()}` : ''

  const res = await retoolDb.query(
    `SELECT m.id, m.case_id, m.direction, m.channel, m.subject, m.body, m.status, m.created_by,
       m.ai_generated, m.created_at::text AS created_at, c.case_number, cl.name AS client_name
     FROM communications m JOIN cases c ON c.id = m.case_id JOIN clients cl ON cl.id = c.client_id
     ${whereSql} ORDER BY m.created_at DESC LIMIT 100`, params)
  return { rows: res.data }
}
