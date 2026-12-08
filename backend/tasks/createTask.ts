// Create a task for a case and log it.
import { getWorkspaceUser } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = { caseId: number; title: string; description?: string; assignedTo?: string; priority?: string; dueDate?: string }

export default async function createTask(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const p = req.params
  const caseId = Number(p.caseId)
  if (!caseId) return { error: 'caseId is required' }
  if (!p.title || !p.title.trim()) return { error: 'Task title is required' }
  const priorities = ['low', 'medium', 'high']
  const priority = p.priority && priorities.includes(p.priority) ? p.priority : 'medium'

  const caseCheck = await retoolDb.query<{ case_number: string }>('SELECT case_number FROM cases WHERE id = $1', [caseId])
  if (!caseCheck.data[0]) return { error: 'Case not found' }

  const wsUser = await getWorkspaceUser(req.user)
  const ins = await retoolDb.query<{ id: number }>(
    'INSERT INTO tasks (case_id, title, description, assigned_to, status, priority, due_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
    [caseId, p.title.trim(), p.description ?? '', p.assignedTo ?? null, 'open', priority, p.dueDate || null, wsUser.name])
  const taskId = ins.data[0]!.id
  await logActivity(caseId, wsUser.name, 'task.created', 'task', taskId, `Task created: ${p.title.trim()}`)
  await retoolDb.query('UPDATE cases SET last_updated = NOW() WHERE id = $1', [caseId])
  return { ok: true, taskId }
}
