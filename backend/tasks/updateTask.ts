// Update task status/priority/assignment; sets completed_at when done.
import { getWorkspaceUser } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = { taskId: number; status?: string; priority?: string; assignedTo?: string; dueDate?: string }

const STATUSES = ['open', 'in_progress', 'done', 'blocked']
const PRIORITIES = ['low', 'medium', 'high']

export default async function updateTask(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const p = req.params
  const taskId = Number(p.taskId)
  if (!taskId) return { error: 'taskId is required' }
  if (p.status && !STATUSES.includes(p.status)) return { error: `Invalid status. Allowed: ${STATUSES.join(', ')}` }
  if (p.priority && !PRIORITIES.includes(p.priority)) return { error: `Invalid priority. Allowed: ${PRIORITIES.join(', ')}` }

  const existing = await retoolDb.query<{ case_id: number; title: string; status: string }>('SELECT case_id, title, status FROM tasks WHERE id = $1', [taskId])
  if (!existing.data[0]) return { error: 'Task not found' }

  const changeset: Record<string, unknown> = {}
  if (p.status !== undefined) changeset.status = p.status
  if (p.priority !== undefined) changeset.priority = p.priority
  if (p.assignedTo !== undefined) changeset.assigned_to = p.assignedTo
  if (p.dueDate !== undefined) changeset.due_date = p.dueDate
  if (p.status === 'done') changeset.completed_at = new Date().toISOString()
  if (p.status && p.status !== 'done') changeset.completed_at = null
  if (!Object.keys(changeset).length) return { ok: true, unchanged: true }

  const cols = Object.keys(changeset)
  const setSql = cols.map((c, i) => `${c} = $${i + 1}`).join(', ')
  await retoolDb.query(`UPDATE tasks SET ${setSql} WHERE id = $${cols.length + 1}`, [...cols.map((c) => changeset[c]), taskId])

  const wsUser = await getWorkspaceUser(req.user)
  const caseId = existing.data[0].case_id
  await logActivity(caseId, wsUser.name, 'task.updated', 'task', taskId, `Task "${existing.data[0].title}" updated: ${cols.join(', ')}`)
  await retoolDb.query('UPDATE cases SET last_updated = NOW() WHERE id = $1', [caseId])
  return { ok: true, taskId }
}
