// Create a case (with optional new client + vehicle) and log the action.
import { getWorkspaceUser } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = {
  clientName: string
  clientEmail?: string
  clientPhone?: string
  caseType: string
  status?: string
  priority?: string
  attorneyId?: number
  jurisdiction?: string
  description?: string
  vehicle?: { year?: number; make?: string; model?: string; vin?: string; mileage?: number; purchasePrice?: string }
}

export default async function createCase(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const p = req.params
  const errors: string[] = []
  if (!p.clientName || !p.clientName.trim()) errors.push('Client name is required')
  if (!p.caseType) errors.push('Case type is required')
  if (p.vehicle?.year && (p.vehicle.year < 1980 || p.vehicle.year > 2100)) errors.push('Vehicle year must be between 1980 and 2100')
  if (errors.length) return { error: errors.join('; ') }

  const wsUser = await getWorkspaceUser(req.user)

  // Reuse an existing client with the same name, otherwise create one.
  const existing = await retoolDb.query<{ id: number }>('SELECT id FROM clients WHERE LOWER(name) = $1', [p.clientName.trim().toLowerCase()])
  let clientId: number
  if (existing.data[0]) {
    clientId = existing.data[0].id
  } else {
    const ins = await retoolDb.query<{ id: number }>('INSERT INTO clients (name, email, phone) VALUES ($1,$2,$3) RETURNING id', [p.clientName.trim(), p.clientEmail ?? null, p.clientPhone ?? null])
    clientId = ins.data[0]!.id
  }

  // Demo case numbering: next sequence based on current max.
  const seqRes = await retoolDb.query<{ max: string | null }>("SELECT MAX(CAST(SPLIT_PART(case_number,'-',3) AS INTEGER)) AS max FROM cases WHERE case_number LIKE 'KL-%'")
  const nextSeq = (seqRes.data[0]?.max ?? 0) + 1
  const caseNumber = `KL-DEMO-${String(nextSeq).padStart(4, '0')}`

  const caseIns = await retoolDb.query<{ id: number }>(
    `INSERT INTO cases (case_number, client_id, case_type, status, priority, attorney_id, intake_date, description, jurisdiction)
     VALUES ($1,$2,$3,$4,$5,$6,CURRENT_DATE,$7,$8) RETURNING id`,
    [caseNumber, clientId, p.caseType, p.status ?? 'intake', p.priority ?? 'medium', p.attorneyId ?? null, p.description ?? '', p.jurisdiction ?? 'California'])
  const caseId = caseIns.data[0]!.id

  if (p.vehicle && (p.vehicle.make || p.vehicle.model)) {
    await retoolDb.query('INSERT INTO vehicles (case_id, year, make, model, vin, mileage, purchase_price) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [caseId, p.vehicle.year ?? null, p.vehicle.make ?? null, p.vehicle.model ?? null, p.vehicle.vin ?? null, p.vehicle.mileage ?? null, p.vehicle.purchasePrice ?? null])
  }

  await retoolDb.query("UPDATE cases SET last_updated = NOW() WHERE id = $1", [caseId])
  await logActivity(caseId, wsUser.name, 'case.created', 'case', caseId, `Case ${caseNumber} created for ${p.clientName.trim()}`)

  const created = await retoolDb.query('SELECT case_number FROM cases WHERE id = $1', [caseId])
  return { ok: true, caseId, caseNumber: created.data[0]?.case_number ?? caseNumber }
}
