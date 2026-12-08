// One call for the Overview dashboard: KPIs, case activity, AI feed, deadlines, agent performance.
export default async function getOverview() {
  const monthStart = new Date()
  monthStart.setDate(1)
  const ms = monthStart.toISOString().slice(0, 10)

  const [kpi, docApprovals, caseActivity, aiFeed, deadlines, agentPerf, usageByAgent, taskStats] = await Promise.all([
    retoolDb.query<{ active: number; total: number; new_this_month: number }>(
      `SELECT
         COUNT(*) FILTER (WHERE status NOT IN ('closed_won','closed_lost'))::int AS active,
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE intake_date >= $1)::int AS new_this_month
       FROM cases`, [ms]),
    retoolDb.query<{ docs: number; awaiting: number }>(
      `SELECT
         (SELECT COUNT(*)::int FROM documents) AS docs,
         (SELECT COUNT(*)::int FROM approvals WHERE status = 'pending') AS awaiting`),
    retoolDb.query(`SELECT c.id, c.case_number, c.case_type, c.status, c.priority, c.last_updated::text AS last_updated,
        cl.name AS client, u.name AS attorney
      FROM cases c JOIN clients cl ON cl.id = c.client_id LEFT JOIN users u ON u.id = c.attorney_id
      ORDER BY c.last_updated DESC LIMIT 8`),
    retoolDb.query(`SELECT r.id, r.run_type, r.agent_name, r.status, r.output_summary, r.created_at::text AS created_at, c.case_number
      FROM ai_runs r LEFT JOIN cases c ON c.id = r.case_id
      ORDER BY r.created_at DESC LIMIT 8`),
    retoolDb.query(`SELECT t.id, t.title, t.priority, t.status, t.due_date::text AS due_date, c.case_number, cl.name AS client
      FROM tasks t JOIN cases c ON c.id = t.case_id JOIN clients cl ON cl.id = c.client_id
      WHERE t.status IN ('open','in_progress','blocked')
      ORDER BY t.due_date ASC LIMIT 8`),
    retoolDb.query(`SELECT agent_name,
        COUNT(*)::int AS total_runs,
        COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
        COUNT(*) FILTER (WHERE status = 'pending_approval')::int AS pending
      FROM ai_runs GROUP BY agent_name`),
    retoolDb.query(`SELECT u.agent_name,
        SUM(u.tokens_used)::int AS tokens,
        SUM(u.cost_estimate)::numeric AS cost
      FROM ai_usage u WHERE u.usage_date >= (CURRENT_DATE - INTERVAL '7 days') GROUP BY u.agent_name ORDER BY tokens DESC`),
    retoolDb.query<{ tasks_done: number; tasks_total: number; ai_comms: number }>(
      `SELECT
         (SELECT COUNT(*)::int FROM tasks WHERE status = 'done') AS tasks_done,
         (SELECT COUNT(*)::int FROM tasks) AS tasks_total,
         (SELECT COUNT(*)::int FROM communications WHERE ai_generated = TRUE) AS ai_comms`),
  ])

  return {
    kpis: {
      activeCases: kpi.data[0]?.active ?? 0,
      totalCases: kpi.data[0]?.total ?? 0,
      newCasesThisMonth: kpi.data[0]?.new_this_month ?? 0,
      documentsProcessed: docApprovals.data[0]?.docs ?? 0,
      pendingApprovals: docApprovals.data[0]?.awaiting ?? 0,
      aiTasksCompleted: taskStats.data[0]?.tasks_done ?? 0,
      tasksTotal: taskStats.data[0]?.tasks_total ?? 0,
    },
    caseActivity: caseActivity.data,
    aiFeed: aiFeed.data,
    deadlines: deadlines.data,
    agentPerformance: agentPerf.data,
    usageByAgent: usageByAgent.data,
    aiCommunications: taskStats.data[0]?.ai_comms ?? 0,
  }
}
