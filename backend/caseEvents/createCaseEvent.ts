// Add an event to the evidence timeline of a case.
import { getWorkspaceUser } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = { caseId: number; eventDate: string; eventType: string; title: string; description?: string; source?: string }

const EVENT_TYPES = ['purchase', 'defect_reported', 'repair_attempt', 'correspondence', 'inspection', 'evidence', 'intake', 'analysis', 'filing', 'other']

export default async function createCaseEvent(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const p = req.params
  const caseId = Number(p.caseId)
  if (!caseId) return { error: 'caseId is required' }
  if (!p.title || !p.title.trim()) return { error: 'Event title is required' }
  if (!p.eventDate || !/^\d{4}-\d{2}-\d{2}$/.test(p.eventDate)) return { error: 'Event date must be in YYYY-MM-DD format' }
  const eventType = EVENT_TYPES.includes(p.eventType) ? p.eventType : 'other'

  const caseCheck = await retoolDb.query<{ case_number: string }>('SELECT case_number FROM cases WHERE id = $1', [caseId])
  if (!caseCheck.data[0]) return { error: 'Case not found' }

  const wsUser = await getWorkspaceUser(req.user)
  const ins = await retoolDb.query<{ id: number }>(
    'INSERT INTO case_events (case_id, event_date, event_type, title, description, source) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
    [caseId, p.eventDate, eventType, p.title.trim(), p.description ?? '', p.source ?? 'Manual entry'])
  await logActivity(caseId, wsUser.name, 'event.created', 'case_event', ins.data[0]!.id, `Timeline event added: ${p.title.trim()}`)
  await retoolDb.query('UPDATE cases SET last_updated = NOW() WHERE id = $1', [caseId])
  return { ok: true, eventId: ins.data[0]!.id }
}
