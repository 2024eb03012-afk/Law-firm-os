// Document listing with case/status/category filters.
type Params = { caseId?: number; status?: string; category?: string; reviewStatus?: string; search?: string }

export default async function listDocuments(req: { params: Params }) {
  const p = req.params
  const where: string[] = []
  const params: unknown[] = []
  const add = (clause: string, ...values: unknown[]) => {
    const start = params.length
    params.push(...values)
    let i = start
    where.push(clause.replace(/\$\?/g, () => `$${++i}`))
  }
  if (p.caseId) add('d.case_id = $? ', p.caseId)
  if (p.status && p.status !== 'all') add('d.processing_status = $? ', p.status)
  if (p.category && p.category !== 'all') add('d.category = $? ', p.category)
  if (p.reviewStatus && p.reviewStatus !== 'all') add('d.review_status = $? ', p.reviewStatus)
  if (p.search) add('d.name ILIKE $? ', `%${p.search}%`)

  const whereSql = where.length ? `WHERE ${where.join('AND ').trimEnd()}` : ''
  const [rows, facets] = await Promise.all([
    retoolDb.query(`SELECT d.id, d.case_id, d.name, d.doc_type, d.category, d.file_size,
        d.upload_date::text AS upload_date, d.processing_status, d.extracted_info, d.review_status,
        c.case_number, cl.name AS client_name
      FROM documents d JOIN cases c ON c.id = d.case_id JOIN clients cl ON cl.id = c.client_id
      ${whereSql} ORDER BY d.upload_date DESC LIMIT 100`, params),
    retoolDb.query<{ category: string; status: string }>('SELECT DISTINCT category, processing_status AS status FROM documents'),
  ])
  return {
    rows: rows.data,
    facets: {
      categories: [...new Set(facets.data.map((r) => r.category))].sort(),
      statuses: [...new Set(facets.data.map((r) => r.status))].sort(),
    },
  }
}
