// Document Generation Agent: generates a first draft from permitted case data.
// Drafts are always saved in draft status; nothing is ever sent or filed automatically.
import { loadCaseContext, contextToText, recordUsage, logActivity } from '../shared/caseContext'
import { getWorkspaceUser } from '../shared/rbac'

type Params = { caseId: number; docType: string; tone?: string; template?: string; instructions?: string }

export const DOC_TYPES = ['Case Summary', 'Client Update Email', 'Evidence Checklist', 'Demand Letter Draft', 'Internal Case Review', 'Follow-up Letter']
const TONES = ['professional', 'formal', 'plain-language', 'empathetic']

export default async function generateDraft(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const caseId = Number(req.params.caseId)
  const docType = req.params.docType
  if (!caseId || !docType) return { error: 'Case and document type are required' }
  if (!DOC_TYPES.includes(docType)) return { error: `Invalid document type. Allowed: ${DOC_TYPES.join(', ')}` }
  const tone = req.params.tone && TONES.includes(req.params.tone) ? req.params.tone : 'professional'

  const ctx = await loadCaseContext(caseId)
  if (!ctx) return { error: 'Case not found' }
  const wsUser = await getWorkspaceUser(req.user)

  const instruction = `You are the Document Generation Agent for a consumer law firm workspace. Draft a "${docType}" for the case below using ONLY the data provided. Tone: ${tone}. ${req.params.template ? `Follow the ${req.params.template} template structure.` : ''} ${req.params.instructions ? `Additional instructions: ${req.params.instructions}` : ''}

CASE DATA:
${contextToText(ctx)}

Rules:
- Use only facts from the data; where information is missing, insert [GAP: description] placeholders instead of inventing content.
- Never cite statutes, regulations, or case law unless they appear verbatim in the case data.
- Begin the document with this exact header line: "AI-GENERATED DRAFT — REQUIRES ATTORNEY REVIEW BEFORE ANY USE".
- Do not include any signature block that implies the document was sent or filed.
- Keep the draft under 700 words. Return plain text only.`

  let content = ''
  let tokens = 0
  try {
    const result = await openai.text.generate({ instruction, model: 'gpt-4o-mini', temperature: 0.4 })
    content = result.data.queryData.data
    tokens = result.data.queryData.metadata.tokenUsage?.totalTokens ?? 0
  } catch (e) {
    return { error: `AI provider call failed: ${e instanceof Error ? e.message : String(e)}` }
  }

  const ins = await retoolDb.query<{ id: number }>(
    `INSERT INTO drafts (case_id, doc_type, title, content, tone, status, created_by)
     VALUES ($1,$2,$3,$4,$5,'draft',$6) RETURNING id`,
    [caseId, docType, `${docType} — ${ctx.caseRow.case_number}`, content, tone, `Document Generation Agent`])

  await retoolDb.query('INSERT INTO ai_runs (case_id, run_type, agent_name, status, input_summary, output_summary, output, tokens_used, cost_estimate, model, simulated) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,FALSE)',
    [caseId, 'document_generation', 'Document Generation Agent', 'completed', `${docType} (${tone})`, `First draft generated (${tokens} tokens)`, content.slice(0, 4000), tokens, (tokens * 0.0000022).toFixed(4), 'gpt-4o-mini'])
  await recordUsage('Document Generation Agent', 'document_generation', tokens || 2000, 'gpt-4o-mini', caseId, (tokens || 2000) * 0.0000022)
  await logActivity(caseId, 'Document Generation Agent', 'draft.created', 'draft', ins.data[0]!.id, `${docType} draft generated; requires attorney review`)

  return { ok: true, draftId: ins.data[0]!.id, content, tokens, caseNumber: ctx.caseRow.case_number, docType }
}
