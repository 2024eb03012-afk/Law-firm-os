// Update a case (fields + vehicle) and log the change.
import { getWorkspaceUser } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = {
  caseId: number
  caseType?: string
  status?: string
  priority?: string
  attorneyId?: number | null
  jurisdiction?: string
  description?: string
  vehicle?: { year?: number | null; make?: string | null; model?: string | null; vin?: string | null; mileage?: number | null; warrantyStatus?: string | null }
}

const CASE_STATUSES = ['intake', 'active', 'under_review', 'demand_sent', 'settlement_discussions', 'litigation', 'closed_won', 'closed_lost']
const PRIORITIES = ['low', 'medium', 'high']

export default async function updateCase(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const p = req.params
  const caseId = Number(p.caseId)
  if (!caseId) return { error: 'caseId is required' }
  if (p.status && !CASE_STATUSES.includes(p.status)) return { error: `Invalid status. Allowed: ${CASE_STATUSES.join(', ')}` }
  if (p.priority && !PRIORITIES.includes(p.priority)) return { error: `Invalid priority. Allowed: ${PRIORITIES.join(', ')}` }

  const wsUser = await getWorkspaceUser(req.user)
  const existing = await retoolDb.query<{ case_number: string }>('SELECT case_number FROM cases WHERE id = $1', [caseId])
  if (!existing.data[0]) return { error: 'Case not found' }

  const changeset: Record<string, unknown> = {}
  if (p.caseType !== undefined) changeset.case_type = p.caseType
  if (p.status !== undefined) changeset.status = p.status
  if (p.priority !== undefined) changeset.priority = p.priority
  if (p.attorneyId !== undefined) changeset.attorney_id = p.attorneyId
  if (p.jurisdiction !== undefined) changeset.jurisdiction = p.jurisdiction
  if (p.description !== undefined) changeset.description = p.description

  if (Object.keys(changeset).length) {
    const cols = Object.keys(changeset)
    const setSql = cols.map((c, i) => `${c} = $${i + 1}`).join(', ')
    await retoolDb.query(`UPDATE cases SET ${setSql}, last_updated = NOW() WHERE id = $${cols.length + 1}`, [...cols.map((c) => changeset[c]), caseId])
    await logActivity(caseId, wsUser.name, 'case.updated', 'case', caseId, `Updated: ${cols.join(', ')}`)
  }

  if (p.vehicle) {
    const veh = await retoolDb.query<{ id: number }>('SELECT id FROM vehicles WHERE case_id = $1', [caseId])
    const vChangeset: Record<string, unknown> = {}
    if (p.vehicle.year !== undefined) vChangeset.year = p.vehicle.year
    if (p.vehicle.make !== undefined) vChangeset.make = p.vehicle.make
    if (p.vehicle.model !== undefined) vChangeset.model = p.vehicle.model
    if (p.vehicle.vin !== undefined) vChangeset.vin = p.vehicle.vin
    if (p.vehicle.mileage !== undefined) vChangeset.mileage = p.vehicle.mileage
    if (p.vehicle.warrantyStatus !== undefined) vChangeset.warranty_status = p.vehicle.warrantyStatus
    if (Object.keys(vChangeset).length) {
      if (veh.data[0]) {
        const cols = Object.keys(vChangeset)
        const setSql = cols.map((c, i) => `${c} = $${i + 1}`).join(', ')
        await retoolDb.query(`UPDATE vehicles SET ${setSql} WHERE id = $${cols.length + 1}`, [...cols.map((c) => vChangeset[c]), veh.data[0].id])
      } else {
        await retoolDb.query('INSERT INTO vehicles (case_id, year, make, model, vin, mileage, warranty_status) VALUES ($1,$2,$3,$4,$5,$6,$7)', [caseId, vChangeset.year ?? null, vChangeset.make ?? null, vChangeset.model ?? null, vChangeset.vin ?? null, vChangeset.mileage ?? null, vChangeset.warranty_status ?? null])
      }
      await logActivity(caseId, wsUser.name, 'vehicle.updated', 'vehicle', caseId, 'Vehicle information updated')
      await retoolDb.query('UPDATE cases SET last_updated = NOW() WHERE id = $1', [caseId])
    }
  }

  return { ok: true, caseId, caseNumber: existing.data[0].case_number }
}
