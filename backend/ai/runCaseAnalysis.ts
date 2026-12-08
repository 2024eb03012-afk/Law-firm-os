// Case Intelligence Agent: runs a grounded case analysis with the configured
// OpenAI provider and saves the result for attorney review.
import { loadCaseContext, contextToText, recordUsage, logActivity } from '../shared/caseContext'

type Params = { caseId: number }

export default async function runCaseAnalysis(req: { params: Params }) {
  const caseId = Number(req.params.caseId)
  if (!caseId) return { error: 'caseId is required' }

  const ctx = await loadCaseContext(caseId)
  if (!ctx) return { error: 'Case not found' }
  const caseText = contextToText(ctx)

  const instruction = `You are the Case Intelligence Agent for a consumer law firm workspace. Analyze ONLY the case data below. Do not invent facts, dates, statutes, or case citations.

CASE DATA:
${caseText}

Return ONLY valid JSON (no markdown fences) with this exact shape:
{
  "case_overview": string,
  "key_facts": [{ "fact": string, "source": string, "source_backed": boolean }],
  "evidence": { "available": [{ "item": string, "source": string }], "missing": [{ "item": string, "why_it_matters": string }] },
  "timeline": [{ "date": string, "event": string, "source": string }],
  "potential_issues": [{ "issue": string, "type": "inconsistency" | "missing_information" | "requires_attorney_review", "detail": string }],
  "recommended_next_steps": [{ "step": string, "rationale": string, "requires_approval": boolean }]
}
Rules: mark "source_backed": false for anything you infer rather than read directly from the data. Timeline must use dates from the data only. Recommended next steps are operational suggestions only, never legal conclusions. If data is missing say so.`

  let analysis: unknown = null
  let raw = ''
  let tokens = 0
  try {
    const result = await openai.text.generate({ instruction, model: 'gpt-4o-mini', temperature: 0.2 })
    raw = result.data.queryData.data
    tokens = result.data.queryData.metadata.tokenUsage?.totalTokens ?? 0
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/^```\s*/, '').replace(/```\s*$/, '').trim()
    analysis = JSON.parse(cleaned)
  } catch {
    analysis = null
  }

  const summary = analysis
    ? `Case analysis for ${ctx.caseRow.case_number}: ${Object.keys(analysis as object).length} sections; ${(analysis as { potential_issues?: unknown[] }).potential_issues?.length ?? 0} potential issues identified`
    : 'Case analysis generated (unstructured output)'

  const runIns = await retoolDb.query<{ id: number }>(
    `INSERT INTO ai_runs (case_id, run_type, agent_name, status, input_summary, output_summary, output, tokens_used, cost_estimate, model, simulated)
     VALUES ($1,'case_analysis','Case Intelligence Agent','completed',$2,$3,$4,$5,$6,'gpt-4o-mini',FALSE) RETURNING id`,
    [caseId, `Case ${ctx.caseRow.case_number} records`, summary, raw, tokens, (tokens * 0.0000022).toFixed(4)])

  // Analysis results always wait for attorney review.
  await retoolDb.query(
    `INSERT INTO approvals (item_name, item_type, case_id, created_by, agent_name, priority, status, preview, content)
     VALUES ($1,'case_analysis',$2,'AI Agent','Case Intelligence Agent',$3,'pending',$4,$5)`,
    [`Case Analysis Report — ${ctx.caseRow.case_number}`, caseId, ctx.caseRow.priority, `AI case analysis for ${ctx.caseRow.case_number}. ${summary}. Requires attorney review.`, raw])

  await recordUsage('Case Intelligence Agent', 'case_analysis', tokens || 2600, 'gpt-4o-mini', caseId, (tokens || 2600) * 0.0000022)
  await logActivity(caseId, 'Case Intelligence Agent', 'ai.analysis.completed', 'ai_run', runIns.data[0]!.id, summary)
  await retoolDb.query('UPDATE cases SET last_updated = NOW() WHERE id = $1', [caseId])

  return { ok: true, runId: runIns.data[0]!.id, analysis, raw, structured: analysis !== null, caseNumber: ctx.caseRow.case_number }
}
