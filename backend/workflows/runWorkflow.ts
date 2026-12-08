// Start a workflow run. Steps execute as a simulated pipeline; any step marked
// as an approval gate stops the run in awaiting_approval and files an approval
// record for an attorney.
import { getWorkspaceUser } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = { workflowId: number; caseId?: number }

type Step = { name: string; type: string }

export default async function runWorkflow(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const workflowId = Number(req.params.workflowId)
  if (!workflowId) return { error: 'workflowId is required' }
  const wfRes = await retoolDb.query<{ id: number; name: string; steps: Step[]; status: string }>('SELECT id, name, steps, status FROM workflows WHERE id = $1', [workflowId])
  const wf = wfRes.data[0]
  if (!wf) return { error: 'Workflow not found' }
  if (wf.status !== 'active') return { error: 'Workflow is paused. Activate it before running.' }

  const wsUser = await getWorkspaceUser(req.user)
  const caseId = req.params.caseId ? Number(req.params.caseId) : null
  const steps: Step[] = Array.isArray(wf.steps) ? wf.steps : []

  // Demo execution: every step succeeds sequentially; approval-type steps stop the run.
  const approvalIdx = steps.findIndex((s) => s.type === 'approval')
  const completedThrough = approvalIdx >= 0 ? approvalIdx : steps.length
  const stepsDetail = steps.map((s, i) => ({
    ...s,
    state: i < completedThrough ? 'completed' : i === completedThrough && approvalIdx >= 0 ? 'awaiting_approval' : 'pending',
    note: i < completedThrough ? 'Completed in demo run' : undefined,
  }))

  const status = approvalIdx >= 0 ? 'awaiting_approval' : 'completed'
  const execIns = await retoolDb.query<{ id: number }>(
    `INSERT INTO workflow_executions (workflow_id, started_at, finished_at, status, current_step, steps_detail, triggered_by)
     VALUES ($1, NOW(), NOW(), $2, $3, $4, $5) RETURNING id`,
    [workflowId, status, approvalIdx >= 0 ? steps[approvalIdx]!.name : 'Completed', JSON.stringify(stepsDetail), wsUser.name])
  const execId = execIns.data[0]!.id

  await retoolDb.query('UPDATE workflows SET last_run_at = NOW() WHERE id = $1', [workflowId])

  if (approvalIdx >= 0) {
    await retoolDb.query(
      `INSERT INTO approvals (item_name, item_type, case_id, created_by, agent_name, priority, status, preview, content)
       VALUES ($1,'workflow_action',$2,$3,$4,$5,'pending',$6,$7)`,
      [`${wf.name} — step approval required`, caseId, wf.name, wf.name, 'medium',
        `Workflow run reached its approval gate: "${steps[approvalIdx]!.name}". Attorney authorization is required before any consequential action.`, `Workflow execution #${execId} paused at: ${steps[approvalIdx]!.name}`])
  }

  await logActivity(caseId, wf.name, 'workflow.run', 'workflow_execution', execId, `${wf.name} run ${status === 'awaiting_approval' ? 'paused at approval gate' : 'completed'} (demo simulation)`)
  return { ok: true, executionId: execId, status, stepsDetail, approvalGate: approvalIdx >= 0 ? steps[approvalIdx]!.name : null }
}
