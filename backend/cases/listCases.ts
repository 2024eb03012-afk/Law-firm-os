// Case listing with search, filtering, sorting, pagination.
type Params = {
  search?: string
  status?: string
  priority?: string
  caseType?: string
  attorneyId?: number
  sort?: 'case_number' | 'last_updated' | 'priority' | 'status' | 'intake_date'
  dir?: 'asc' | 'desc'
  page?: number
  pageSize?: number
}

const SORTABLE = new Set(['case_number', 'last_updated', 'priority', 'status', 'intake_date'])

export default async function listCases(req: { params: Params }) {
  const p = req.params
  const where: string[] = []
  const params: unknown[] = []
  const add = (clause: string, ...values: unknown[]) => {
    const start = params.length
    params.push(...values)
    let i = start
    where.push(clause.replace(/\$\?/g, () => `$${++i}`))
  }
  if (p.search) add(`(c.case_number ILIKE $? OR cl.name ILIKE $? OR v.make ILIKE $? OR v.model ILIKE $?)`, `%${p.search}%`, `%${p.search}%`, `%${p.search}%`, `%${p.search}%`)
  if (p.status && p.status !== 'all') add('c.status = $? ', p.status)
  if (p.priority && p.priority !== 'all') add('c.priority = $? ', p.priority)
  if (p.caseType && p.caseType !== 'all') add('c.case_type = $? ', p.caseType)
  if (p.attorneyId) add('c.attorney_id = $? ', p.attorneyId)

  const whereSql = where.length ? `WHERE ${where.join('AND ').trimEnd()}` : ''
  const sortCol = p.sort && SORTABLE.has(p.sort) ? p.sort : 'last_updated'
  const dir = p.dir === 'asc' ? 'ASC' : 'DESC'
  const page = Math.max(1, p.page ?? 1)
  const pageSize = Math.min(50, Math.max(5, p.pageSize ?? 8))
  const offset = (page - 1) * pageSize

  const base = `FROM cases c
    JOIN clients cl ON cl.id = c.client_id
    LEFT JOIN users u ON u.id = c.attorney_id
    LEFT JOIN vehicles v ON v.case_id = c.id
    ${whereSql}`

  const [rowsRes, countRes, facetRes] = await Promise.all([
    retoolDb.query(`SELECT c.id, c.case_number, c.case_type, c.status, c.priority, c.intake_date::text AS intake_date,
        c.last_updated::text AS last_updated, cl.name AS client_name, u.name AS attorney_name,
        COALESCE(v.year::text || ' ', '') || COALESCE(v.make || ' ', '') || COALESCE(v.model, '') AS vehicle
      ${base} ORDER BY ${sortCol} ${dir} NULLS LAST LIMIT ${pageSize} OFFSET ${offset}`.replace(/\s+/g, ' '), params),
    retoolDb.query(`SELECT COUNT(*)::int AS total ${base}`, params),
    retoolDb.query<{ case_type: string; status: string; priority: string }>('SELECT DISTINCT case_type, status, priority FROM cases'),
  ])

  const total = countRes.data[0]?.total ?? 0
  return {
    rows: rowsRes.data,
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    facets: {
      caseTypes: [...new Set(facetRes.data.map((r) => r.case_type))].sort(),
      statuses: [...new Set(facetRes.data.map((r) => r.status))].sort(),
    },
  }
}
