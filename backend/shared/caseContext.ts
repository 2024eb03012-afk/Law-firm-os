// Builds the permitted case context text used to ground AI requests.
export type CaseRow = {
  id: number; case_number: string; case_type: string; status: string; priority: string
  jurisdiction: string; description: string | null; intake_date: string
}
export type ClientRow = { name: string; email: string | null; phone: string | null; notes: string | null }
export type VehicleRow = { year: number; make: string; model: string; vin: string; mileage: number; purchase_date: string; purchase_price: string; warranty_status: string }
export type DocRow = { id: number; name: string; category: string; doc_type: string; processing_status: string; review_status: string; extracted_info: string | null }
export type EventRow = { id: number; event_date: string; event_type: string; title: string; description: string | null; source: string | null }
export type TaskRow = { id: number; title: string; status: string; priority: string; due_date: string; assigned_to: string | null }

export async function loadCaseContext(caseId: number) {
  const caseRes = await retoolDb.query<CaseRow & { client_id: number; attorney_id: number }>(
    'SELECT * FROM cases WHERE id = $1', [caseId])
  const caseRow = caseRes.data[0]
  if (!caseRow) return null
  const clientRes = await retoolDb.query<ClientRow>('SELECT name, email, phone, notes FROM clients WHERE id = $1', [caseRow.client_id])
  const vehicleRes = await retoolDb.query<VehicleRow>('SELECT year, make, model, vin, mileage, purchase_date, purchase_price, warranty_status FROM vehicles WHERE case_id = $1', [caseId])
  const docRes = await retoolDb.query<DocRow>('SELECT id, name, category, doc_type, processing_status, review_status, extracted_info FROM documents WHERE case_id = $1 ORDER BY upload_date DESC', [caseId])
  const eventRes = await retoolDb.query<EventRow>('SELECT id, event_date, event_type, title, description, source FROM case_events WHERE case_id = $1 ORDER BY event_date ASC', [caseId])
  const taskRes = await retoolDb.query<TaskRow>('SELECT id, title, status, priority, due_date::text AS due_date, assigned_to FROM tasks WHERE case_id = $1 ORDER BY due_date ASC', [caseId])
  const commRes = await retoolDb.query<{ subject: string; status: string; direction: string; created_at: string }>('SELECT subject, status, direction, created_at FROM communications WHERE case_id = $1 ORDER BY created_at DESC LIMIT 10', [caseId])
  const attorneyRes = await retoolDb.query<{ name: string }>('SELECT name FROM users WHERE id = $1', [caseRow.attorney_id])
  return {
    caseRow, client: clientRes.data[0] ?? null, vehicle: vehicleRes.data[0] ?? null,
    documents: docRes.data, events: eventRes.data, tasks: taskRes.data,
    communications: commRes.data, attorney: attorneyRes.data[0]?.name ?? 'Unassigned',
  }
}

export function contextToText(ctx: NonNullable<Awaited<ReturnType<typeof loadCaseContext>>>): string {
  const lines: string[] = []
  lines.push(`Case ${ctx.caseRow.case_number} | Type: ${ctx.caseRow.case_type} | Status: ${ctx.caseRow.status} | Priority: ${ctx.caseRow.priority} | Jurisdiction: ${ctx.caseRow.jurisdiction}`)
  lines.push(`Attorney: ${ctx.attorney} | Intake: ${ctx.caseRow.intake_date}`)
  lines.push(`Description: ${ctx.caseRow.description ?? 'n/a'}`)
  if (ctx.client) lines.push(`Client: ${ctx.client.name} | Email: ${ctx.client.email ?? 'n/a'} | Phone: ${ctx.client.phone ?? 'n/a'} | Notes: ${ctx.client.notes ?? 'n/a'}`)
  if (ctx.vehicle) lines.push(`Vehicle: ${ctx.vehicle.year} ${ctx.vehicle.make} ${ctx.vehicle.model} | VIN ${ctx.vehicle.vin} | Mileage ${ctx.vehicle.mileage} | Purchased ${ctx.vehicle.purchase_date} for $${ctx.vehicle.purchase_price} | Warranty: ${ctx.vehicle.warranty_status}`)
  lines.push('Documents:')
  for (const d of ctx.documents) lines.push(`  - ${d.name} [${d.category}] status=${d.processing_status} review=${d.review_status}${d.extracted_info ? ` | extracted: ${d.extracted_info}` : ''}`)
  lines.push('Timeline events (chronological):')
  for (const e of ctx.events) lines.push(`  - ${e.event_date} [${e.event_type}] ${e.title}: ${e.description ?? ''} (source: ${e.source ?? 'n/a'})`)
  lines.push('Tasks:')
  for (const t of ctx.tasks) lines.push(`  - ${t.title} [${t.status}] priority=${t.priority} due=${t.due_date}`)
  if (ctx.communications.length) {
    lines.push('Recent communications:')
    for (const m of ctx.communications) lines.push(`  - ${m.direction} "${m.subject}" (${m.status})`)
  }
  return lines.join('\n')
}

export async function logActivity(caseId: number | null, actor: string, action: string, entityType: string, entityId: number | null, details: string) {
  await retoolDb.query('INSERT INTO activity_logs (case_id, actor, action, entity_type, entity_id, details) VALUES ($1,$2,$3,$4,$5,$6)', [caseId, actor, action, entityType, entityId, details])
}

export async function recordUsage(agent: string, runType: string, tokens: number, model: string, caseId: number | null, cost: number) {
  const today = new Date().toISOString().slice(0, 10)
  await retoolDb.query('INSERT INTO ai_usage (usage_date, agent_name, run_type, tokens_used, cost_estimate, model, case_id) VALUES ($1,$2,$3,$4,$5,$6,$7)', [today, agent, runType, tokens, cost.toFixed(4), model, caseId])
}
