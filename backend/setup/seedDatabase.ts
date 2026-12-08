import { DDL_STATEMENTS } from './ddl'
import { USERS, CLIENTS, CASES, VEHICLES, WORKFLOWS, INTEGRATIONS, eventsFor } from './demoData'

type SeedParams = { force?: boolean }

function iso(daysAgo: number): string {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  return d.toISOString().slice(0, 10)
}
function ts(daysAgo: number, hoursOffset = 0): string {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  d.setHours(9 + hoursOffset, 30, 0, 0)
  return d.toISOString()
}

type DocSeed = { case_number: string; name: string; doc_type: string; category: string; status: string; review: string; info: string | null; days_ago: number; size: number }
const DOCS: DocSeed[] = [
  { case_number: 'KL-DEMO-0001', name: 'Purchase Agreement.pdf', doc_type: 'pdf', category: 'Purchase Agreements', status: 'processed', review: 'reviewed', info: 'Purchase date 2023-03-15, price $52,990, Capital EV Motors, arbitration clause p.4', days_ago: 60, size: 421000 },
  { case_number: 'KL-DEMO-0001', name: 'Repair Order 8841.pdf', doc_type: 'pdf', category: 'Repair Orders', status: 'processed', review: 'reviewed', info: 'Visit 2023-06-12, complaint: steering noise at low speed, outcome: no fault found, 2 days in shop', days_ago: 55, size: 184000 },
  { case_number: 'KL-DEMO-0001', name: 'Repair Order 9012.pdf', doc_type: 'pdf', category: 'Repair Orders', status: 'processed', review: 'reviewed', info: 'Visit 2023-07-22, battery pack software update, technician notes: range variance within spec', days_ago: 50, size: 176000 },
  { case_number: 'KL-DEMO-0001', name: 'Repair Order 9155.pdf', doc_type: 'pdf', category: 'Repair Orders', status: 'processed', review: 'reviewed', info: 'Visit 2023-09-05, rear sway bar links replaced, client reports noise returned after ~300 miles', days_ago: 45, size: 192000 },
  { case_number: 'KL-DEMO-0001', name: 'Repair Order 9340.pdf', doc_type: 'pdf', category: 'Repair Orders', status: 'processed', review: 'reviewed', info: 'Visit 2023-10-24, steering rack assembly replaced, battery firmware re-flashed, issues persisted', days_ago: 40, size: 205000 },
  { case_number: 'KL-DEMO-0001', name: 'Independent Inspection Report.pdf', doc_type: 'pdf', category: 'Inspection Reports', status: 'processed', review: 'flagged', info: 'Confirms abnormal steering rack play (0.4 deg) and cell imbalance in battery pack; contradicts service center "no fault found" notes', days_ago: 30, size: 512000 },
  { case_number: 'KL-DEMO-0001', name: 'Client Email Thread (Mar-Aug).pdf', doc_type: 'pdf', category: 'Client Correspondence', status: 'needs_review', review: 'pending', info: '14 messages between client and dealer; includes written defect complaints on 2023-06-01 and 2023-07-10', days_ago: 25, size: 640000 },
  { case_number: 'KL-DEMO-0001', name: 'Damage Photos.zip', doc_type: 'image', category: 'Evidence Photos', status: 'processed', review: 'reviewed', info: '6 photographs of steering components and dashboard warning screenshots', days_ago: 20, size: 3400000 },
  { case_number: 'KL-DEMO-0002', name: 'Extended Warranty Contract.pdf', doc_type: 'pdf', category: 'Warranty Documents', status: 'processed', review: 'reviewed', info: 'Coverage term 6yr/75k, brake system listed as covered component', days_ago: 48, size: 260000 },
  { case_number: 'KL-DEMO-0002', name: 'Brake Repair Invoice.pdf', doc_type: 'pdf', category: 'Repair Orders', status: 'processed', review: 'reviewed', info: 'Brake actuator replaced 2024-01-18, defect recurred 2024-03-02', days_ago: 38, size: 158000 },
  { case_number: 'KL-DEMO-0002', name: 'Service Bulletins.csv', doc_type: 'csv', category: 'Other', status: 'needs_review', review: 'pending', info: 'Two manufacturer bulletins reference brake actuator faults on this model year', days_ago: 33, size: 42000 },
  { case_number: 'KL-DEMO-0003', name: 'Demand Letter (sent).pdf', doc_type: 'pdf', category: 'Client Correspondence', status: 'processed', review: 'reviewed', info: 'Formal demand sent 2024-04-02; restitution of $48,700 requested', days_ago: 80, size: 121000 },
  { case_number: 'KL-DEMO-0003', name: 'Battery Diagnostic Report.pdf', doc_type: 'pdf', category: 'Inspection Reports', status: 'processed', review: 'reviewed', info: 'Three diagnostic visits recorded; module 3 degradation above threshold', days_ago: 70, size: 310000 },
  { case_number: 'KL-DEMO-0004', name: 'Maintenance Records.txt', doc_type: 'txt', category: 'Other', status: 'processed', review: 'reviewed', info: 'Oil changes every 7,500 miles per dealer log; contradicts denial letter claim of missed service', days_ago: 36, size: 8000 },
  { case_number: 'KL-DEMO-0004', name: 'Coverage Denial Letter.pdf', doc_type: 'pdf', category: 'Warranty Documents', status: 'processed', review: 'flagged', info: 'Denial cites "improper maintenance"; maintenance log shows compliant service intervals', days_ago: 35, size: 143000 },
  { case_number: 'KL-DEMO-0005', name: 'Settlement Correspondence.pdf', doc_type: 'pdf', category: 'Client Correspondence', status: 'processed', review: 'reviewed', info: 'Manufacturer offered repurchase minus mileage deduction; client considering', days_ago: 15, size: 198000 },
  { case_number: 'KL-DEMO-0006', name: 'Vehicle History Report.pdf', doc_type: 'pdf', category: 'Other', status: 'needs_review', review: 'pending', info: 'Report shows prior accident on 2021-08-14 not disclosed at sale', days_ago: 28, size: 275000 },
  { case_number: 'KL-DEMO-0007', name: 'Repair Order 2214.docx', doc_type: 'docx', category: 'Repair Orders', status: 'uploaded', review: 'pending', info: null, days_ago: 6, size: 88000 },
  { case_number: 'KL-DEMO-0008', name: 'Airbag Warning Photos.jpg', doc_type: 'image', category: 'Evidence Photos', status: 'processing', review: 'pending', info: null, days_ago: 2, size: 2100000 },
  { case_number: 'KL-DEMO-0012', name: 'CPO Inspection Checklist.pdf', doc_type: 'pdf', category: 'Inspection Reports', status: 'uploaded', review: 'pending', info: null, days_ago: 4, size: 132000 },
]

type TaskSeed = { case_number: string; title: string; description: string; assigned: string; status: string; priority: string; due_days: number; created_by: string }
const TASKS: TaskSeed[] = [
  { case_number: 'KL-DEMO-0001', title: 'Obtain manufacturer inspection report', description: 'Manufacturer has not released its internal inspection report. Send written request with deadline.', assigned: 'James Okafor', status: 'in_progress', priority: 'high', due_days: 5, created_by: 'Case Intelligence Agent' },
  { case_number: 'KL-DEMO-0001', title: 'Confirm mileage at each repair visit', description: 'Mileage readings are missing from Repair Order 9155. Contact dealer service department.', assigned: 'James Okafor', status: 'open', priority: 'medium', due_days: 9, created_by: 'Case Intelligence Agent' },
  { case_number: 'KL-DEMO-0001', title: 'Draft demand letter for attorney review', description: 'First draft under generation in Document Generation module; requires attorney approval before anything is sent.', assigned: 'Document Generation Agent', status: 'open', priority: 'high', due_days: 7, created_by: 'Maya Rodriguez' },
  { case_number: 'KL-DEMO-0002', title: 'Request complete brake service history', description: 'Obtain full service history from dealership to complete evidence checklist.', assigned: 'James Okafor', status: 'open', priority: 'medium', due_days: 12, created_by: 'David Chen' },
  { case_number: 'KL-DEMO-0003', title: 'Log manufacturer response to demand', description: 'Awaiting response to demand letter sent 2024-04-02. Follow up if no response by deadline.', assigned: 'Emily Tran', status: 'open', priority: 'high', due_days: 3, created_by: 'Maya Rodriguez' },
  { case_number: 'KL-DEMO-0004', title: 'Compile maintenance log exhibits', description: 'Assemble maintenance records as exhibits responding to the coverage denial.', assigned: 'James Okafor', status: 'in_progress', priority: 'medium', due_days: 8, created_by: 'David Chen' },
  { case_number: 'KL-DEMO-0005', title: 'Prepare settlement comparison memo', description: 'Compare repurchase offer against statutory restitution alternatives for client decision.', assigned: 'Sarah Knight', status: 'open', priority: 'high', due_days: 4, created_by: 'Sarah Knight' },
  { case_number: 'KL-DEMO-0006', title: 'Interview client on misrepresentation timeline', description: 'Schedule call to document what dealer representatives said about vehicle history.', assigned: 'Maya Rodriguez', status: 'open', priority: 'medium', due_days: 10, created_by: 'Maya Rodriguez' },
  { case_number: 'KL-DEMO-0007', title: 'Complete intake checklist', description: 'New matter: confirm purchase documents, first repair record, and warranty terms received.', assigned: 'James Okafor', status: 'open', priority: 'low', due_days: 14, created_by: 'New Client Intake Agent' },
  { case_number: 'KL-DEMO-0008', title: 'Schedule independent airbag inspection', description: 'Book third-party inspection of airbag warning fault before statute deadline.', assigned: 'Emily Tran', status: 'blocked', priority: 'high', due_days: 2, created_by: 'Sarah Knight' },
]

type CommSeed = { case_number: string; client: string; direction: string; subject: string; status: string; days_ago: number; ai: boolean; by: string; excerpt: string }
const COMMS: CommSeed[] = [
  { case_number: 'KL-DEMO-0001', client: 'John Miller', direction: 'outbound', subject: 'Case status update — inspection report received', status: 'sent', days_ago: 28, ai: false, by: 'Maya Rodriguez', excerpt: 'We received the independent inspection report and are reviewing the findings with the repair history...' },
  { case_number: 'KL-DEMO-0001', client: 'John Miller', direction: 'inbound', subject: 'RE: Case status update', status: 'received', days_ago: 27, ai: false, by: 'John Miller', excerpt: 'Thank you for the update. The steering issue is still happening every week. What happens next?' },
  { case_number: 'KL-DEMO-0001', client: 'John Miller', direction: 'outbound', subject: 'Documents needed — mileage records', status: 'pending_approval', days_ago: 1, ai: true, by: 'Client Communication Agent', excerpt: 'DRAFT (AI-generated, awaiting attorney approval): We need the mileage readings noted during each service visit...' },
  { case_number: 'KL-DEMO-0002', client: 'Patricia Gomez', direction: 'outbound', subject: 'Confirming your service appointment', status: 'sent', days_ago: 20, ai: false, by: 'David Chen', excerpt: 'Confirming the appointment with the inspection facility on Thursday at 10:00 AM...' },
  { case_number: 'KL-DEMO-0003', client: 'Robert Kim', direction: 'outbound', subject: 'Demand letter sent to manufacturer', status: 'sent', days_ago: 80, ai: false, by: 'Maya Rodriguez', excerpt: 'This confirms the demand letter was delivered to the manufacturer on April 2...' },
  { case_number: 'KL-DEMO-0003', client: 'Robert Kim', direction: 'inbound', subject: 'Question about timeline', status: 'received', days_ago: 66, ai: false, by: 'Robert Kim', excerpt: 'How long does the manufacturer usually take to respond to a demand letter?' },
  { case_number: 'KL-DEMO-0004', client: 'Angela Foster', direction: 'outbound', subject: 'Request for maintenance records', status: 'draft', days_ago: 5, ai: true, by: 'Client Communication Agent', excerpt: 'DRAFT: To respond to the coverage denial, we would like to confirm your maintenance history with you...' },
  { case_number: 'KL-DEMO-0005', client: 'Michael Thompson', direction: 'outbound', subject: 'Settlement offer received — next steps', status: 'sent', days_ago: 12, ai: false, by: 'Sarah Knight', excerpt: 'We received the repurchase offer and are preparing a comparison for your review...' },
  { case_number: 'KL-DEMO-0006', client: 'Lisa Nguyen', direction: 'outbound', subject: 'Welcome — next steps for your case', status: 'pending_approval', days_ago: 2, ai: true, by: 'Client Communication Agent', excerpt: 'DRAFT (AI-generated): Welcome to Knight Law Group. Here is what happens next in your case...' },
  { case_number: 'KL-DEMO-0008', client: 'Karen Willis', direction: 'inbound', subject: 'Warning light appeared again', status: 'received', days_ago: 3, ai: false, by: 'Karen Willis', excerpt: 'The airbag warning came on again this morning. I took a photo. Should I bring the car in?' },
]

type ApprovalSeed = { item: string; type: string; case_number: string; agent: string; priority: string; days_ago: number; preview: string }
const APPROVALS: ApprovalSeed[] = [
  { item: 'Case Analysis Report — KL-DEMO-0001', type: 'case_analysis', case_number: 'KL-DEMO-0001', agent: 'Case Intelligence Agent', priority: 'high', days_ago: 1, preview: 'AI case analysis covering case overview, key facts, evidence gaps, timeline, potential issues, and recommended next steps. Findings marked as source-backed or assumption.' },
  { item: 'Client Update Email — John Miller', type: 'email_draft', case_number: 'KL-DEMO-0001', agent: 'Client Communication Agent', priority: 'medium', days_ago: 1, preview: 'Draft email requesting mileage readings from each service visit. AI-generated; requires attorney review before sending.' },
  { item: 'Demand Letter Draft — KL-DEMO-0003', type: 'legal_draft', case_number: 'KL-DEMO-0003', agent: 'Document Generation Agent', priority: 'high', days_ago: 2, preview: 'First draft of formal demand letter. Never sent automatically; attorney must review and approve before any filing or sending.' },
  { item: 'Document Classification — Service Bulletins.csv', type: 'document_classification', case_number: 'KL-DEMO-0002', agent: 'Document Processing Agent', priority: 'low', days_ago: 3, preview: 'Document classified as manufacturer service bulletin (confidence 0.82). Two bulletins match brake actuator issue. Flagged for confirmation.' },
  { item: 'Case Review Report — KL-DEMO-0005', type: 'case_update', case_number: 'KL-DEMO-0005', agent: 'Case Review Agent', priority: 'medium', days_ago: 4, preview: 'Internal review: settlement discussions active, two incomplete tasks, mileage deduction question requires attorney decision.' },
]

export default async function seedDatabase(req: { params: SeedParams }) {
  const force = req.params?.force === true
  for (const sql of DDL_STATEMENTS) {
    await retoolDb.query(sql)
  }
  const existing = await retoolDb.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM cases')
  if (existing.data[0] && existing.data[0].count > 0 && !force) {
    return { status: 'already_seeded', counts: { cases: existing.data[0].count } }
  }

  // Users
  for (const u of USERS) {
    await retoolDb.query('INSERT INTO users (name, email, role, title) VALUES ($1, $2, $3, $4)', [u.name, u.email, u.role, u.title])
  }
  const userRows = await retoolDb.query<{ id: number; name: string }>('SELECT id, name FROM users')
  const userByName = new Map(userRows.data.map((r) => [r.name, r.id]))

  // Clients
  for (const c of CLIENTS) {
    await retoolDb.query('INSERT INTO clients (name, email, phone, address, preferred_contact, notes) VALUES ($1,$2,$3,$4,$5,$6)', [c.name, c.email, c.phone, c.address, c.preferred_contact, c.notes])
  }
  const clientRows = await retoolDb.query<{ id: number; name: string }>('SELECT id, name FROM clients')
  const clientByName = new Map(clientRows.data.map((r) => [r.name, r.id]))

  // Cases
  for (const c of CASES) {
    await retoolDb.query(
      'INSERT INTO cases (case_number, client_id, case_type, status, priority, attorney_id, intake_date, description, jurisdiction) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [c.case_number, clientByName.get(c.client)!, c.case_type, c.status, c.priority, userByName.get(c.attorney)!, iso(c.intake_days_ago), c.description, c.jurisdiction],
    )
  }
  const caseRows = await retoolDb.query<{ id: number; case_number: string; client_id: number }>('SELECT id, case_number, client_id FROM cases')
  const caseByNumber = new Map(caseRows.data.map((r) => [r.case_number, r]))
  const clientIdByNumber = new Map(caseRows.data.map((r) => [r.case_number, r.client_id]))

  // Vehicles
  for (const [num, v] of Object.entries(VEHICLES)) {
    const c = caseByNumber.get(num)!
    await retoolDb.query('INSERT INTO vehicles (case_id, year, make, model, vin, mileage, purchase_date, purchase_price, warranty_status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [c.id, v.year, v.make, v.model, v.vin, v.mileage, iso(v.purchase_days_ago), v.price, v.warranty])
  }

  // Documents
  for (const d of DOCS) {
    const c = caseByNumber.get(d.case_number)!
    await retoolDb.query(
      'INSERT INTO documents (case_id, name, doc_type, category, file_size, upload_date, processing_status, extracted_info, review_status, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [c.id, d.name, d.doc_type, d.category, d.size, ts(d.days_ago), d.status, d.info, d.review, 'James Okafor'],
    )
  }
  const docRows = await retoolDb.query<{ id: number; name: string }>('SELECT id, name FROM documents')
  const docByName = new Map(docRows.data.map((r) => [r.name, r.id]))

  // Extracted entities (sample, tied to KL-DEMO-0001 documents)
  const entities: Array<[string, string, string, string, number]> = [
    ['Repair Order 8841.pdf', 'date', '2023-06-12', 'First repair visit date for steering complaint', 0.98],
    ['Repair Order 9340.pdf', 'part', 'Steering rack assembly', 'Component replaced on fourth visit', 0.94],
    ['Independent Inspection Report.pdf', 'measurement', '0.4 degrees abnormal play', 'Steering rack measurement from third-party inspection', 0.9],
    ['Purchase Agreement.pdf', 'amount', '$52,990.00', 'Vehicle purchase price', 0.99],
    ['Client Email Thread (Mar-Aug).pdf', 'person', 'Service Advisor M. Delgado', 'Dealer contact named throughout the thread', 0.86],
  ]
  for (const [docName, type, value, context, conf] of entities) {
    await retoolDb.query('INSERT INTO extracted_entities (document_id, entity_type, entity_value, context, confidence) VALUES ($1,$2,$3,$4,$5)', [docByName.get(docName)!, type, value, context, conf])
  }

  // Case events
  let eventCount = 0
  for (const c of CASES) {
    const row = caseByNumber.get(c.case_number)!
    for (const e of eventsFor(c.case_number)) {
      await retoolDb.query('INSERT INTO case_events (case_id, event_date, event_type, title, description, source) VALUES ($1,$2,$3,$4,$5,$6)', [row.id, iso(e.event_days_ago), e.event_type, e.title, e.description, e.source])
      eventCount++
    }
  }

  // Tasks
  for (const t of TASKS) {
    const c = caseByNumber.get(t.case_number)!
    const due = new Date()
    due.setDate(due.getDate() + t.due_days)
    await retoolDb.query('INSERT INTO tasks (case_id, title, description, assigned_to, status, priority, due_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [c.id, t.title, t.description, t.assigned, t.status, t.priority, due.toISOString().slice(0, 10), t.created_by])
  }

  // Workflows
  for (const w of WORKFLOWS) {
    await retoolDb.query('INSERT INTO workflows (name, description, trigger, steps, status, last_run_at, success_rate) VALUES ($1,$2,$3,$4,$5,$6,$7)', [w.name, w.description, w.trigger, JSON.stringify(w.steps), 'active', ts(2), [98.2, 95.4, 97.1, 96.0, 99.0][WORKFLOWS.indexOf(w)]])
  }
  const wfRows = await retoolDb.query<{ id: number; name: string }>('SELECT id, name FROM workflows')
  const wfByName = new Map(wfRows.data.map((r) => [r.name, r.id]))

  // Workflow executions (5 seeded)
  const wfExecs: Array<{ wf: string; status: string; step: string; err: string | null; days_ago: number }> = [
    { wf: 'Case Intelligence Agent', status: 'awaiting_approval', step: 'Save findings for attorney review', err: null, days_ago: 1 },
    { wf: 'Client Communication Agent', status: 'completed', step: 'Submit messages for approval', err: null, days_ago: 2 },
    { wf: 'Document Processing Agent', status: 'completed', step: 'Flag uncertain information for review', err: null, days_ago: 3 },
    { wf: 'New Client Intake Agent', status: 'failed', step: 'Check required fields', err: 'Missing required field: purchase_date on intake record INT-0142', days_ago: 4 },
    { wf: 'Case Review Agent', status: 'completed', step: 'Generate internal review report', err: null, days_ago: 5 },
  ]
  for (const e of wfExecs) {
    const steps = WORKFLOWS.find((w) => w.name === e.wf)!.steps
    const stepIdx = steps.findIndex((s) => s.name === e.step)
    await retoolDb.query('INSERT INTO workflow_executions (workflow_id, started_at, finished_at, status, current_step, steps_detail, error, triggered_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [wfByName.get(e.wf)!, ts(e.days_ago), e.status === 'running' ? null : ts(e.days_ago, 1), e.status, e.step, JSON.stringify(steps.map((s, i) => ({ ...s, state: i < stepIdx ? 'completed' : i === stepIdx && e.status !== 'failed' ? 'completed' : i === stepIdx ? 'failed' : 'pending' }))), e.err, 'Sarah Knight'])
  }

  // Approvals
  for (const a of APPROVALS) {
    const c = caseByNumber.get(a.case_number)!
    await retoolDb.query('INSERT INTO approvals (item_name, item_type, case_id, created_by, agent_name, priority, status, preview, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [a.item, a.type, c.id, 'AI Agent', a.agent, a.priority, 'pending', a.preview, ts(a.days_ago)])
  }

  // Communications
  for (const m of COMMS) {
    const c = caseByNumber.get(m.case_number)!
    await retoolDb.query('INSERT INTO communications (case_id, client_id, direction, channel, subject, body, status, created_by, ai_generated, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [c.id, clientIdByNumber.get(m.case_number)!, m.direction, 'email', m.subject, m.excerpt, m.status, m.by, m.ai, ts(m.days_ago)])
  }

  // AI runs + usage
  const runs: Array<{ type: string; agent: string; caseNum: string | null; summary: string; days_ago: number; tokens: number }> = [
    { type: 'case_analysis', agent: 'Case Intelligence Agent', caseNum: 'KL-DEMO-0001', summary: 'Structured case analysis generated; 3 evidence gaps identified', days_ago: 14 },
    { type: 'case_analysis', agent: 'Case Intelligence Agent', caseNum: 'KL-DEMO-0002', summary: 'Evidence analysis and timeline generated', days_ago: 9 },
    { type: 'document_summary', agent: 'Document Processing Agent', caseNum: 'KL-DEMO-0001', summary: 'Inspection report summarized and flagged for attorney review', days_ago: 30 },
    { type: 'email_draft', agent: 'Client Communication Agent', caseNum: 'KL-DEMO-0001', summary: 'Draft email requesting mileage records; submitted for approval', days_ago: 1 },
    { type: 'email_draft', agent: 'Client Communication Agent', caseNum: 'KL-DEMO-0004', summary: 'Draft email for maintenance records request', days_ago: 5 },
    { type: 'research', agent: 'Research Assistant', caseNum: null, summary: 'Simulated research session: statutory requirements checklist (demo)', days_ago: 6 },
    { type: 'document_generation', agent: 'Document Generation Agent', caseNum: 'KL-DEMO-0003', summary: 'Demand letter first draft generated; submitted for approval', days_ago: 2 },
    { type: 'case_review', agent: 'Case Review Agent', caseNum: 'KL-DEMO-0005', summary: 'Internal review report generated', days_ago: 4 },
  ]
  for (const r of runs) {
    const cid = r.caseNum ? caseByNumber.get(r.caseNum)!.id : null
    await retoolDb.query('INSERT INTO ai_runs (case_id, run_type, agent_name, status, input_summary, output_summary, output, tokens_used, cost_estimate, model, simulated, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [cid, r.type, r.agent, 'completed', '—', r.summary, r.summary, r.tokens, (r.tokens * 0.0000022).toFixed(4), 'gpt-4o-mini', false, ts(r.days_ago)])
  }
  for (let i = 0; i < 45; i++) {
    const agent = ['Case Intelligence Agent', 'Document Processing Agent', 'Client Communication Agent', 'Document Generation Agent', 'Case Review Agent', 'Research Assistant'][i % 6]
    const tokens = 900 + ((i * 731) % 4200)
    await retoolDb.query('INSERT INTO ai_usage (usage_date, agent_name, run_type, tokens_used, cost_estimate, model, case_id) VALUES ($1,$2,$3,$4,$5,$6,$7)', [iso(i % 30), agent, ['case_analysis', 'document_summary', 'email_draft', 'document_generation', 'case_review', 'research'][i % 6], tokens, (tokens * 0.0000022).toFixed(4), 'gpt-4o-mini', caseByNumber.get(CASES[i % CASES.length].case_number)!.id])
  }

  // Activity logs
  const logs: Array<{ caseNum: string | null; actor: string; action: string; details: string; days_ago: number }> = [
    { caseNum: 'KL-DEMO-0001', actor: 'Maya Rodriguez', action: 'case.updated', details: 'Case status changed to Under Review', days_ago: 14 },
    { caseNum: 'KL-DEMO-0001', actor: 'Case Intelligence Agent', action: 'ai.analysis.completed', details: 'Case analysis generated; awaiting attorney review', days_ago: 14 },
    { caseNum: 'KL-DEMO-0001', actor: 'Document Processing Agent', action: 'document.processed', details: 'Independent Inspection Report processed and flagged', days_ago: 30 },
    { caseNum: 'KL-DEMO-0001', actor: 'Client Communication Agent', action: 'email.drafted', details: 'Client update email drafted and submitted for approval', days_ago: 1 },
    { caseNum: 'KL-DEMO-0003', actor: 'Document Generation Agent', action: 'draft.created', details: 'Demand letter draft created', days_ago: 2 },
    { caseNum: 'KL-DEMO-0005', actor: 'Case Review Agent', action: 'review.completed', details: 'Internal case review report generated', days_ago: 4 },
    { caseNum: 'KL-DEMO-0002', actor: 'David Chen', action: 'case.updated', details: 'Added service bulletins to evidence file', days_ago: 33 },
    { caseNum: 'KL-DEMO-0007', actor: 'New Client Intake Agent', action: 'intake.created', details: 'Intake record created for new client matter', days_ago: 12 },
    { caseNum: 'KL-DEMO-0008', actor: 'Sarah Knight', action: 'task.created', details: 'Independent inspection scheduling task created', days_ago: 10 },
    { caseNum: null, actor: 'Sarah Knight', action: 'workflow.started', details: 'Manual run: Case Review Agent across active matters', days_ago: 5 },
    { caseNum: 'KL-DEMO-0006', actor: 'Document Processing Agent', action: 'document.flagged', details: 'Vehicle history report flagged: undisclosed accident found', days_ago: 28 },
    { caseNum: 'KL-DEMO-0001', actor: 'James Okafor', action: 'evidence.uploaded', details: 'Damage photos uploaded to evidence file', days_ago: 20 },
  ]
  for (const l of logs) {
    await retoolDb.query('INSERT INTO activity_logs (case_id, actor, action, details, created_at) VALUES ($1,$2,$3,$4,$5)', [l.caseNum ? caseByNumber.get(l.caseNum)!.id : null, l.actor, l.action, l.details, ts(l.days_ago)])
  }

  // Integrations
  for (const i of INTEGRATIONS) {
    await retoolDb.query('INSERT INTO integrations (name, category, description, status, last_synced, config_note) VALUES ($1,$2,$3,$4,$5,$6)', [i.name, i.category, i.description, i.status, i.status === 'connected' ? ts(0) : null, i.config_note])
  }

  return {
    status: force ? 'reseeded' : 'seeded',
    counts: { users: USERS.length, clients: CLIENTS.length, cases: CASES.length, vehicles: Object.keys(VEHICLES).length, documents: DOCS.length, case_events: eventCount, tasks: TASKS.length, workflows: WORKFLOWS.length, workflow_executions: wfExecs.length, approvals: APPROVALS.length, communications: COMMS.length, ai_runs: runs.length, ai_usage: 45 },
  }
}
