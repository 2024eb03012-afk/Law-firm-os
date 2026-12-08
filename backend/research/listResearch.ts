// Research history: past research sessions (simulated demo runs).
export default async function listResearch() {
  const res = await retoolDb.query(
    `SELECT r.id, r.input_summary, r.output_summary, r.created_at::text AS created_at, r.simulated, c.case_number
     FROM ai_runs r LEFT JOIN cases c ON c.id = r.case_id
     WHERE r.run_type = 'research' ORDER BY r.created_at DESC LIMIT 20`)
  return { rows: res.data }
}
