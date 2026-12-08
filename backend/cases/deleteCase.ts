// Delete a case (admin only). Cascades to vehicle/documents/events/tasks/comms via FK.
import { getWorkspaceUser, canDeleteCases } from '../shared/rbac'

export default async function deleteCase(req: { params: { caseId: number }; user: { email?: string; fullName?: string } }) {
  const caseId = Number(req.params.caseId)
  if (!caseId) return { error: 'caseId is required' }
  const wsUser = await getWorkspaceUser(req.user)
  if (!canDeleteCases(wsUser.role)) {
    return { error: 'Only admins can delete cases. Ask an administrator if this case must be removed.' }
  }
  const existing = await retoolDb.query<{ case_number: string }>('SELECT case_number FROM cases WHERE id = $1', [caseId])
  if (!existing.data[0]) return { error: 'Case not found' }
  await retoolDb.query('DELETE FROM activity_logs WHERE case_id = $1', [caseId])
  await retoolDb.query('DELETE FROM ai_runs WHERE case_id = $1', [caseId])
  await retoolDb.query('DELETE FROM approvals WHERE case_id = $1', [caseId])
  await retoolDb.query('DELETE FROM drafts WHERE case_id = $1', [caseId])
  await retoolDb.query('UPDATE ai_usage SET case_id = NULL WHERE case_id = $1', [caseId])
  await retoolDb.query('DELETE FROM cases WHERE id = $1', [caseId])
  await retoolDb.query('INSERT INTO activity_logs (case_id, actor, action, entity_type, details) VALUES (NULL,$1,$2,$3,$4)', [wsUser.name, 'case.deleted', 'case', `Case ${existing.data[0].case_number} deleted by admin`])
  return { ok: true, deletedCaseNumber: existing.data[0].case_number }
}
