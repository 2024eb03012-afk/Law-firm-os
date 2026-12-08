// Resolve an approval (approve / reject / request changes). Attorney+ only.
// This is the human-in-the-loop gate: nothing consequential runs without it.
import { getWorkspaceUser, canResolveApprovals } from '../shared/rbac'
import { logActivity } from '../shared/caseContext'

type Params = { approvalId: number; decision: 'approved' | 'rejected' | 'changes_requested'; note?: string }

export default async function resolveApproval(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const approvalId = Number(req.params.approvalId)
  const decision = req.params.decision
  if (!approvalId) return { error: 'approvalId is required' }
  if (!['approved', 'rejected', 'changes_requested'].includes(decision)) return { error: 'decision must be approved, rejected, or changes_requested' }

  const wsUser = await getWorkspaceUser(req.user)
  if (!canResolveApprovals(wsUser.role)) {
    return { error: `Role "${wsUser.role}" cannot resolve approvals. Attorney or admin role required.` }
  }

  const existing = await retoolDb.query<{ item_name: string; item_type: string; case_id: number; status: string; agent_name: string }>('SELECT item_name, item_type, case_id, status, agent_name FROM approvals WHERE id = $1', [approvalId])
  if (!existing.data[0]) return { error: 'Approval not found' }
  if (existing.data[0].status !== 'pending') return { error: `This item was already resolved (${existing.data[0].status}).` }

  const appr = existing.data[0]
  await retoolDb.query('UPDATE approvals SET status = $1, resolved_at = NOW(), resolved_by = $2, resolution_note = $3 WHERE id = $4',
    [decision, wsUser.name, req.params.note || null, approvalId])

  // Propagate the decision to the linked record so statuses stay consistent.
  if (decision === 'approved' || decision === 'rejected') {
    if (appr.item_type === 'email_draft') {
      await retoolDb.query(
        `UPDATE communications SET status = $1, sent_at = CASE WHEN $2 = 'approved' THEN NULL ELSE sent_at END
         WHERE case_id = $3 AND status = 'pending_approval' AND subject = $4`,
        [decision === 'approved' ? 'approved' : 'rejected', decision, appr.case_id, appr.item_name.replace(/^Client Email — /, '')])
    }
    if (appr.item_type === 'legal_draft' || appr.item_type === 'case_analysis') {
      await retoolDb.query(`UPDATE drafts SET status = $1 WHERE case_id = $2 AND status = 'pending_approval' AND title = $3`,
        [decision === 'approved' ? 'approved' : 'changes_requested', appr.case_id, appr.item_name])
    }
  } else if (decision === 'changes_requested') {
    if (appr.item_type === 'legal_draft') {
      await retoolDb.query(`UPDATE drafts SET status = 'changes_requested' WHERE case_id = $1 AND status = 'pending_approval' AND title = $2`, [appr.case_id, appr.item_name])
    }
    if (appr.item_type === 'email_draft') {
      await retoolDb.query(`UPDATE communications SET status = 'draft' WHERE case_id = $1 AND status = 'pending_approval' AND subject = $2`, [appr.case_id, appr.item_name.replace(/^Client Email — /, '')])
    }
  }

  // Workflow executions paused at an approval gate are resumed separately from
  // the Agent Workflows page (updateWorkflowExecution with action 'resume'),
  // which enforces the same attorney-or-above permission.

  await logActivity(appr.case_id, wsUser.name, `approval.${decision}`, 'approval', approvalId, `"${appr.item_name}" ${decision.replace('_', ' ')} by ${wsUser.name}${req.params.note ? ` — note: ${req.params.note}` : ''}`)
  await retoolDb.query('UPDATE cases SET last_updated = NOW() WHERE id = $1', [appr.case_id])

  return { ok: true, decision, resolvedBy: wsUser.name, simulatedSending: appr.item_type === 'email_draft' }
}
