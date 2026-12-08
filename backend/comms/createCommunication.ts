// AI Email Assistant: drafts a client email from permitted case data and
// optionally submits it for attorney approval. Nothing is ever sent for real.
import { loadCaseContext, contextToText, recordUsage, logActivity } from '../shared/caseContext'
import { getWorkspaceUser } from '../shared/rbac'

type Params = { caseId: number; task: string; subject?: string; submitForApproval?: boolean }

export const EMAIL_TASKS = [
  'Request missing documents',
  'Case status update',
  'Meeting confirmation',
  'Follow-up message',
]

export default async function createCommunication(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const caseId = Number(req.params.caseId)
  const task = req.params.task
  if (!caseId) return { error: 'Select a case first' }
  if (!EMAIL_TASKS.includes(task)) return { error: `Invalid task. Allowed: ${EMAIL_TASKS.join(', ')}` }

  const ctx = await loadCaseContext(caseId)
  if (!ctx) return { error: 'Case not found' }
  const wsUser = await getWorkspaceUser(req.user)

  const instruction = `You are the Client Communication Agent for a consumer law firm. Draft a client email for task: "${task}". Use ONLY the case data below. Plain-language, respectful tone. Do not state legal conclusions or advice; describe status and next operational steps only. Where a fact is missing, write [GAP: description]. Do not invent statutes or case law. End with a placeholder signature "[Attorney Name], Knight Law Group".

CASE DATA:
${contextToText(ctx)}

Return format:
SUBJECT: <one line>
BODY:
<email body>`

  let generated = ''
  let tokens = 0
  try {
    const result = await openai.text.generate({ instruction, model: 'gpt-4o-mini', temperature: 0.4 })
    generated = result.data.queryData.data
    tokens = result.data.queryData.metadata.tokenUsage?.totalTokens ?? 0
  } catch (e) {
    return { error: `AI provider call failed: ${e instanceof Error ? e.message : String(e)}` }
  }

  const subjectMatch = generated.match(/SUBJECT:\s*(.+)/i)
  const bodyStart = generated.search(/BODY:\s*/i)
  const subject = (req.params.subject || (subjectMatch ? subjectMatch[1]!.trim() : task)).replace(/\*+/g, '').trim()
  const body = bodyStart >= 0 ? generated.slice(generated.indexOf('\n', bodyStart)).trim() : generated
  const preview = `AI-generated draft email. ${body.slice(0, 220)}…`
  const fullBody = `AI-GENERATED DRAFT — REQUIRES ATTORNEY APPROVAL BEFORE SENDING\n\n${body}`

  const status = req.params.submitForApproval ? 'pending_approval' : 'draft'
  const ins = await retoolDb.query<{ id: number }>(
    `INSERT INTO communications (case_id, client_id, direction, channel, subject, body, status, created_by, ai_generated)
     VALUES ($1,$2,'outbound','email',$3,$4,$5,'Client Communication Agent',TRUE) RETURNING id`,
    [caseId, ctx.caseRow.client_id, subject, fullBody, status])
  const commId = ins.data[0]!.id

  if (req.params.submitForApproval) {
    await retoolDb.query(
      `INSERT INTO approvals (item_name, item_type, case_id, created_by, agent_name, priority, status, preview, content)
       VALUES ($1,'email_draft',$2,'Client Communication Agent','Client Communication Agent',$3,'pending',$4,$5)`,
      [`Client Email — ${subject}`, caseId, ctx.caseRow.priority, preview, fullBody])
  }

  await retoolDb.query('INSERT INTO ai_runs (case_id, run_type, agent_name, status, input_summary, output_summary, output, tokens_used, cost_estimate, model, simulated) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,FALSE)',
    [caseId, 'email_draft', 'Client Communication Agent', 'completed', task, `Draft email "${subject}"`, fullBody, tokens, (tokens * 0.0000022).toFixed(4), 'gpt-4o-mini'])
  await recordUsage('Client Communication Agent', 'email_draft', tokens || 1500, 'gpt-4o-mini', caseId, (tokens || 1500) * 0.0000022)
  await logActivity(caseId, 'Client Communication Agent', 'email.drafted', 'communication', commId, `Draft email "${subject}" created (${status})`)
  await retoolDb.query('UPDATE cases SET last_updated = NOW() WHERE id = $1', [caseId])

  return { ok: true, communicationId: commId, subject, body: fullBody, status, simulatedSending: true, notice: 'Demo only: no real email is sent. Emails require attorney approval and remain simulated.' }
}
