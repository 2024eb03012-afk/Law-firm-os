// Full case workspace payload: case, client, attorney, vehicle, documents,
// evidence timeline, tasks, communications, activity history, latest AI analysis.
export default async function getCaseDetail(req: { params: { caseId: number } }) {
  const caseId = Number(req.params.caseId)
  if (!caseId) return { error: 'caseId is required' }

  const caseRes = await retoolDb.query(`SELECT c.*, cl.name AS client_name, cl.email AS client_email,
      cl.phone AS client_phone, cl.address AS client_address, cl.preferred_contact, cl.notes AS client_notes,
      u.name AS attorney_name
    FROM cases c JOIN clients cl ON cl.id = c.client_id
    LEFT JOIN users u ON u.id = c.attorney_id WHERE c.id = $1`, [caseId])
  const caseRow = caseRes.data[0]
  if (!caseRow) return { error: 'Case not found' }

  const [vehicle, documents, entities, events, tasks, communications, activity, analyses, drafts] = await Promise.all([
    retoolDb.query('SELECT * FROM vehicles WHERE case_id = $1', [caseId]),
    retoolDb.query('SELECT id, name, doc_type, category, file_size, upload_date::text AS upload_date, processing_status, extracted_info, review_status FROM documents WHERE case_id = $1 ORDER BY upload_date DESC', [caseId]),
    retoolDb.query(`SELECT e.id, e.entity_type, e.entity_value, e.context, e.confidence, d.name AS document_name
      FROM extracted_entities e JOIN documents d ON d.id = e.document_id
      WHERE d.case_id = $1 ORDER BY e.id DESC`, [caseId]),
    retoolDb.query('SELECT id, event_date::text AS event_date, event_type, title, description, source FROM case_events WHERE case_id = $1 ORDER BY event_date ASC', [caseId]),
    retoolDb.query('SELECT id, title, description, assigned_to, status, priority, due_date::text AS due_date, created_by, created_at::text AS created_at FROM tasks WHERE case_id = $1 ORDER BY due_date ASC', [caseId]),
    retoolDb.query('SELECT id, direction, channel, subject, body, status, created_by, ai_generated, created_at::text AS created_at FROM communications WHERE case_id = $1 ORDER BY created_at DESC', [caseId]),
    retoolDb.query('SELECT id, actor, action, details, created_at::text AS created_at FROM activity_logs WHERE case_id = $1 ORDER BY created_at DESC LIMIT 50', [caseId]),
    retoolDb.query("SELECT id, run_type, agent_name, status, output, output_summary, model, created_at::text AS created_at FROM ai_runs WHERE case_id = $1 AND run_type = 'case_analysis' ORDER BY created_at DESC LIMIT 1", [caseId]),
    retoolDb.query('SELECT id, doc_type, title, content, status, updated_at::text AS updated_at FROM drafts WHERE case_id = $1 ORDER BY updated_at DESC', [caseId]),
  ])

  return {
    case: caseRow, vehicle: vehicle.data[0] ?? null, documents: documents.data,
    entities: entities.data, events: events.data, tasks: tasks.data,
    communications: communications.data, activity: activity.data,
    latestAnalysis: analyses.data[0] ?? null, drafts: drafts.data,
  }
}
