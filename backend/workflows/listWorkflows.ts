// Workflow listing with recent executions and step details.
export default async function listWorkflows() {
  const [workflows, executions] = await Promise.all([
    retoolDb.query<{ id: number; name: string; description: string; trigger: string; steps: unknown; status: string; last_run_at: string | null; success_rate: string }>(
      'SELECT id, name, description, trigger, steps, status, last_run_at::text AS last_run_at, success_rate FROM workflows ORDER BY id ASC'),
    retoolDb.query(`SELECT e.id, e.workflow_id, e.started_at::text AS started_at, e.finished_at::text AS finished_at,
        e.status, e.current_step, e.steps_detail, e.error, e.triggered_by, w.name AS workflow_name
      FROM workflow_executions e JOIN workflows w ON w.id = e.workflow_id
      ORDER BY e.started_at DESC LIMIT 20`),
  ])
  return { workflows: workflows.data, executions: executions.data }
}
