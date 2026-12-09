// Analytics aggregates. All figures are DEMO estimates built on fictional data,
// except the AI token/cost numbers which come from recorded runs in this demo.
type Params = { days?: number; caseType?: string }

export default async function getAnalytics(req: { params: Params }) {
  const days = Math.min(365, Math.max(7, Number(req.params?.days ?? 30)))
  const caseType = req.params?.caseType && req.params.caseType !== 'all' ? req.params.caseType : null

  const [totals, usageByDay, usageByAgent, modelSplit, workflowStats, taskStats] = await Promise.all([
    retoolDb.query<{ total_cases: number; closed_won: number }>(
      `SELECT COUNT(*)::int AS total_cases,
              COUNT(*) FILTER (WHERE c.status = 'closed_won')::int AS closed_won
       FROM cases c WHERE c.intake_date >= CURRENT_DATE - ($1::int * INTERVAL '1 day')
       ${caseType ? 'AND c.case_type = $2' : ''}`,
      caseType ? [days, caseType] : [days]),
    retoolDb.query(
      `SELECT u.usage_date::text AS usage_date, SUM(u.tokens_used)::int AS tokens, SUM(u.cost_estimate)::numeric AS cost
       FROM ai_usage u ${caseType ? 'JOIN cases c ON c.id = u.case_id' : ''}
       WHERE u.usage_date >= CURRENT_DATE - ($1::int * INTERVAL '1 day')
       ${caseType ? 'AND c.case_type = $2' : ''}
       GROUP BY u.usage_date ORDER BY u.usage_date ASC`,
      caseType ? [days, caseType] : [days]),
    retoolDb.query(
      `SELECT u.agent_name, COUNT(*)::int AS runs, SUM(u.tokens_used)::int AS tokens, SUM(u.cost_estimate)::numeric AS cost
       FROM ai_usage u ${caseType ? 'JOIN cases c ON c.id = u.case_id' : ''}
       WHERE u.usage_date >= CURRENT_DATE - ($1::int * INTERVAL '1 day')
       ${caseType ? 'AND c.case_type = $2' : ''}
       GROUP BY u.agent_name ORDER BY runs DESC`,
      caseType ? [days, caseType] : [days]),
    retoolDb.query(
      `SELECT u.model, COUNT(*)::int AS runs, SUM(u.tokens_used)::int AS tokens, SUM(u.cost_estimate)::numeric AS cost
       FROM ai_usage u ${caseType ? 'JOIN cases c ON c.id = u.case_id' : ''}
       WHERE u.usage_date >= CURRENT_DATE - ($1::int * INTERVAL '1 day')
       ${caseType ? 'AND c.case_type = $2' : ''} GROUP BY u.model`,
      caseType ? [days, caseType] : [days]),
    retoolDb.query<{ total: number; completed: number; failed: number; awaiting: number }>(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE e.status = 'completed')::int AS completed,
              COUNT(*) FILTER (WHERE e.status = 'failed')::int AS failed,
              COUNT(*) FILTER (WHERE e.status = 'awaiting_approval')::int AS awaiting
       FROM workflow_executions e`,
      []),
    retoolDb.query<{ done: number; total: number }>(
      `SELECT COUNT(*) FILTER (WHERE t.status = 'done')::int AS done, COUNT(*)::int AS total
       FROM tasks t JOIN cases c ON c.id = t.case_id
       WHERE 1=1 ${caseType ? 'AND c.case_type = $1' : ''}`,
      caseType ? [caseType] : []),
  ])

  // Document processing time is a DEMO ESTIMATE: uploads and processing happen in the
  // same simulated step in this prototype, so we model an estimated cycle time instead
  // of measuring one.
  const demoProcessingHours = 0.8

  const taskDone = taskStats.data[0]?.done ?? 0
  const taskTotal = taskStats.data[0]?.total ?? 1
  const wfTotal = workflowStats.data[0]?.total ?? 0
  const wfCompleted = workflowStats.data[0]?.completed ?? 0
  const totalRuns = usageByAgent.data.reduce((s, r) => s + Number(r.runs), 0)
  const totalCost = usageByAgent.data.reduce((s, r) => s + Number(r.cost), 0)

  return {
    demoNotice: 'All figures are demo estimates computed from fictional demonstration data. Time-saved and cost figures are modeled estimates, not measured production metrics.',
    kpis: {
      totalCases: totals.data[0]?.total_cases ?? 0,
      closedWon: totals.data[0]?.closed_won ?? 0,
      aiTasksCompleted: totalRuns,
      humanReviewRate: Math.round((taskDone / Math.max(1, taskTotal)) * 100),
      pendingApprovals: workflowStats.data[0]?.awaiting ?? 0,
      workflowSuccessRate: wfTotal ? Math.round((wfCompleted / wfTotal) * 100) : 0,
      estHoursSaved: Math.round(totalRuns * 0.35 * 10) / 10,
      avgDocProcessingHours: demoProcessingHours,
      estCostPerCase: Math.round((totalCost / Math.max(1, totals.data[0]?.total_cases ?? 1)) * 100) / 100,
    },
    usageByDay: usageByDay.data,
    usageByAgent: usageByAgent.data,
    modelSplit: modelSplit.data,
    workflowStats: workflowStats.data[0] ?? { total: 0, completed: 0, failed: 0, awaiting: 0 },
  }
}
