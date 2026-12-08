// Update a workflow execution: resume after approval, complete, or mark failed.
import { getWorkspaceUser, canResolveApprovals } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = { executionId: number; action: 'complete' | 'fail' | 'resume' }

export default async function updateWorkflowExecution(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const executionId = Number(req.params.executionId)
  const action = req.params.action
  if (!executionId) return { error: 'executionId is required' }
  if (!['complete', 'fail', 'resume'].includes(action)) return { error: 'action must be complete, fail, or resume' }

  const existing = await retoolDb.query<{ id: number; status: string; steps_detail: Array<{ name: string; type: string; state?: string }> }>('SELECT id, status, steps_detail FROM workflow_executions WHERE id = $1', [executionId])
  if (!existing.data[0]) return { error: 'Execution not found' }
  const exec = existing.data[0]

  const wsUser = await getWorkspaceUser(req.user)
  if (action === 'resume' && exec.status === 'awaiting_approval' && !canResolveApprovals(wsUser.role)) {
    return { error: 'Only attorneys or admins can resume a workflow that is waiting for approval.' }
  }

  const steps = Array.isArray(exec.steps_detail) ? exec.steps_detail : []
  const newSteps = steps.map((s) => (s.state === 'awaiting_approval' || s.state === 'pending' ? { ...s, state: action === 'fail' ? (s.state === 'awaiting_approval' ? 'completed' : 'pending') : 'completed', note: action === 'complete' ? 'Completed after human authorization' : undefined } : s))

  const newStatus = action === 'fail' ? 'failed' : 'completed'
  const err = action === 'fail' ? 'Marked failed by user (demo)' : null
  await retoolDb.query('UPDATE workflow_executions SET status = $1, finished_at = NOW(), current_step = $2, steps_detail = $3, error = COALESCE($4, error) WHERE id = $5',
    [newStatus, action === 'fail' ? 'Stopped by user' : 'Completed', JSON.stringify(newSteps), err, executionId])

  // Resolve any workflow_action approval tied to this run.
  await retoolDb.query(
    `UPDATE approvals SET status = $1, resolved_at = NOW(), resolved_by = $2, resolution_note = $3
     WHERE item_type = 'workflow_action' AND status = 'pending' AND content LIKE $4`,
    [action === 'fail' ? 'rejected' : 'approved', wsUser.name, action === 'fail' ? 'Workflow run stopped by user' : 'Workflow resumed and completed by user', `%execution #${executionId}%`])

  await logActivity(null, wsUser.name, 'workflow.updated', 'workflow_execution', executionId, `Execution #${executionId} ${newStatus}`)
  return { ok: true, status: newStatus, steps: newSteps }
}
