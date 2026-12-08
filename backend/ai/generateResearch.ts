// Legal research: NO verified research API is connected, so this produces a
// clearly labeled simulated structure — never real statutes or citations.
import { loadCaseContext, logActivity } from '../shared/caseContext'
import { getWorkspaceUser } from '../shared/rbac'

type Params = { query: string; jurisdiction?: string; caseType?: string; caseId?: number }

export default async function generateResearch(req: { params: Params; user: { email?: string; fullName?: string } }) {
  const query = (req.params.query || '').trim()
  if (!query) return { error: 'Research question is required' }
  const jurisdiction = req.params.jurisdiction || 'California'
  const caseType = req.params.caseType || 'Lemon Law'
  const wsUser = await getWorkspaceUser(req.user)

  // Deterministic demo structure. Explicitly labeled simulated throughout.
  const result = {
    simulated: true,
    label: 'DEMO — SIMULATED RESEARCH RESULT',
    notice: 'No verified legal research provider is connected. These are placeholder category prompts, NOT real statutes, regulations, or court decisions. An attorney must verify every authority through an approved research service before relying on anything here.',
    query,
    jurisdiction,
    caseType,
    topic_areas: [
      { area: 'Statutory warranty framework', guidance: `Identify and verify the ${jurisdiction} statutory provisions governing new-vehicle warranty repurchase or replacement for ${caseType} matters. Statute text must be pulled from a verified source.` },
      { area: 'Manufacturer obligations', guidance: `Outline the manufacturer obligations under the applicable warranty regime, including repair attempt thresholds and response timelines. Verify numbers against current statute text.` },
      { area: 'Presumption and eligibility criteria', guidance: `Determine which presumption criteria may apply given the case facts (days out of service, repair attempts, warranty period). The applicability assessment is an attorney decision.` },
      { area: 'Procedural requirements', guidance: `List procedural prerequisites (notice, demand, arbitration programs) that the attorney should investigate for a ${jurisdiction} ${caseType} matter.` },
    ],
    suggested_research_questions: [
      `Which ${jurisdiction} statutes govern ${caseType} claims and what are their current thresholds?`,
      `What notice and cure requirements apply before formal demand?`,
      `What procedural steps have other matters in this case type followed?`,
    ],
    disclaimer: 'AI-generated demonstration content only. Not legal advice. Not verified law. Requires attorney review.',
  }

  const runIns = await retoolDb.query<{ id: number }>(
    `INSERT INTO ai_runs (case_id, run_type, agent_name, status, input_summary, output_summary, output, tokens_used, cost_estimate, model, simulated)
     VALUES ($1,'research','Research Assistant','completed',$2,$3,$4,0,0,'demo-simulated',TRUE) RETURNING id`,
    [req.params.caseId || null, query, 'Simulated research structure generated (demo)', JSON.stringify(result)])

  if (req.params.caseId) {
    await logActivity(Number(req.params.caseId), wsUser.name, 'research.run', 'ai_run', runIns.data[0]!.id, `Simulated research: "${query.slice(0, 80)}"`)
  }

  return { ok: true, runId: runIns.data[0]!.id, result }
}
