// Fictional demonstration data for LawFirm OS.
// All names, cases, vehicles, and records are entirely fictional.

function iso(daysAgo: number): string {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  return d.toISOString().slice(0, 10)
}

export const USERS = [
  { name: 'Sarah Knight', email: 'sarah.knight@knightlaw.demo', role: 'admin', title: 'Managing Attorney' },
  { name: 'David Chen', email: 'david.chen@knightlaw.demo', role: 'attorney', title: 'Senior Litigation Attorney' },
  { name: 'Maya Rodriguez', email: 'maya.rodriguez@knightlaw.demo', role: 'attorney', title: 'Consumer Law Attorney' },
  { name: 'James Okafor', email: 'james.okafor@knightlaw.demo', role: 'paralegal', title: 'Litigation Paralegal' },
  { name: 'Emily Tran', email: 'emily.tran@knightlaw.demo', role: 'operations_manager', title: 'Operations Manager' },
]

export const CLIENTS = [
  { name: 'John Miller', email: 'john.miller@example.com', phone: '(555) 210-4471', address: '412 Birchwood Ln, Sacramento, CA', preferred_contact: 'email', notes: 'Prefers morning contact. Do not call workplace.' },
  { name: 'Patricia Gomez', email: 'p.gomez@example.com', phone: '(555) 883-2094', address: '1180 Sunset Dr, Fresno, CA', preferred_contact: 'phone', notes: 'Spanish preferred for written updates.' },
  { name: 'Robert Kim', email: 'robert.kim@example.com', phone: '(555) 442-9017', address: '77 Marina Blvd, San Francisco, CA', preferred_contact: 'email', notes: 'Works night shift.' },
  { name: 'Angela Foster', email: 'angela.foster@example.com', phone: '(555) 615-3328', address: '9 Cypress Ct, San Jose, CA', preferred_contact: 'email', notes: 'Second vehicle purchased same year.' },
  { name: 'Michael Thompson', email: 'm.thompson@example.com', phone: '(555) 708-5562', address: '2205 Oak Ridge Rd, Modesto, CA', preferred_contact: 'phone', notes: 'Veteran — prioritize scheduling flexibility.' },
  { name: 'Lisa Nguyen', email: 'lisa.nguyen@example.com', phone: '(555) 391-7745', address: '640 Cedar St, Oakland, CA', preferred_contact: 'email', notes: 'Referred by prior client.' },
  { name: 'Daniel Brooks', email: 'daniel.brooks@example.com', phone: '(555) 527-8139', address: '15 Harbor View, Long Beach, CA', preferred_contact: 'email', notes: 'Has extensive repair records in binders.' },
  { name: 'Karen Willis', email: 'karen.willis@example.com', phone: '(555) 964-2280', address: '301 Aspen Way, Bakersfield, CA', preferred_contact: 'phone', notes: 'Requested no text messages.' },
]

type CaseSeed = {
  case_number: string; client: string; case_type: string; status: string; priority: string;
  attorney: string; intake_days_ago: number; description: string; jurisdiction: string;
}

export const CASES: CaseSeed[] = [
  { case_number: 'KL-DEMO-0001', client: 'John Miller', case_type: 'Lemon Law', status: 'under_review', priority: 'high', attorney: 'Maya Rodriguez', intake_days_ago: 64, description: '2023 Tesla Model Y with repeated steering and battery defects across four repair attempts. Presumption period still open.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0002', client: 'Patricia Gomez', case_type: 'Auto Defect', status: 'active', priority: 'high', attorney: 'David Chen', intake_days_ago: 51, description: 'Brake system defect on 2022 SUV. Two repair attempts, defect persists.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0003', client: 'Robert Kim', case_type: 'Lemon Law', status: 'demand_sent', priority: 'medium', attorney: 'Maya Rodriguez', intake_days_ago: 88, description: 'Infotainment and battery faults on 2023 EV sedan. Demand letter sent to manufacturer.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0004', client: 'Angela Foster', case_type: 'Warranty Dispute', status: 'active', priority: 'medium', attorney: 'David Chen', intake_days_ago: 40, description: 'Manufacturer denying warranty coverage for engine failure citing improper maintenance.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0005', client: 'Michael Thompson', case_type: 'Lemon Law', status: 'settlement_discussions', priority: 'high', attorney: 'Sarah Knight', intake_days_ago: 120, description: 'Transmission defects on 2022 truck. Five repair visits, settlement discussions ongoing.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0006', client: 'Lisa Nguyen', case_type: 'Consumer Fraud', status: 'active', priority: 'medium', attorney: 'Maya Rodriguez', intake_days_ago: 33, description: 'Dealer allegedly misrepresented vehicle history and prior accident damage.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0007', client: 'Daniel Brooks', case_type: 'Lemon Law', status: 'intake', priority: 'low', attorney: 'David Chen', intake_days_ago: 12, description: 'Electrical faults on 2024 SUV. Intake stage; gathering repair history.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0008', client: 'Karen Willis', case_type: 'Auto Defect', status: 'active', priority: 'medium', attorney: 'Sarah Knight', intake_days_ago: 27, description: 'Airbag warning light recurring on 2021 sedan since purchase.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0009', client: 'John Miller', case_type: 'Warranty Dispute', status: 'closed_won', priority: 'low', attorney: 'Maya Rodriguez', intake_days_ago: 210, description: 'Prior matter: HVAC compressor defect resolved via manufacturer repurchase.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0010', client: 'Patricia Gomez', case_type: 'Lemon Law', status: 'active', priority: 'low', attorney: 'David Chen', intake_days_ago: 19, description: 'Suspension noise on 2023 crossover. First repair attempt documented.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0011', client: 'Robert Kim', case_type: 'Breach of Contract', status: 'active', priority: 'medium', attorney: 'Sarah Knight', intake_days_ago: 22, description: 'Dealer failed to deliver vehicle as specified in signed purchase agreement.', jurisdiction: 'California' },
  { case_number: 'KL-DEMO-0012', client: 'Angela Foster', case_type: 'Consumer Fraud', status: 'under_review', priority: 'high', attorney: 'Maya Rodriguez', intake_days_ago: 8, description: 'Certified pre-owned vehicle sold with undisclosed frame damage.', jurisdiction: 'California' },
]

export const VEHICLES: Record<string, { year: number; make: string; model: string; vin: string; mileage: number; purchase_days_ago: number; price: string; warranty: string }> = {
  'KL-DEMO-0001': { year: 2023, make: 'Tesla', model: 'Model Y', vin: '5YJ3DEMO1KF000001', mileage: 18700, purchase_days_ago: 500, price: '52990.00', warranty: 'Basic warranty active through 2027' },
  'KL-DEMO-0002': { year: 2022, make: 'Ford', model: 'Explorer', vin: '1FM5K8DH2NGA00002', mileage: 34200, purchase_days_ago: 640, price: '44650.00', warranty: 'Powertrain warranty active' },
  'KL-DEMO-0003': { year: 2023, make: 'Hyundai', model: 'Ioniq 5', vin: 'KM8KRDDF4PU000003', mileage: 15900, purchase_days_ago: 430, price: '48700.00', warranty: '10yr/100k battery warranty' },
  'KL-DEMO-0004': { year: 2021, make: 'Chevrolet', model: 'Silverado', vin: '1GCUYDED6MZ000004', mileage: 52800, purchase_days_ago: 830, price: '52300.00', warranty: 'Disputed — coverage denial issued' },
  'KL-DEMO-0005': { year: 2022, make: 'Ram', model: '1500', vin: '1C6SRFFT4NN000005', mileage: 47600, purchase_days_ago: 720, price: '56100.00', warranty: 'Basic warranty expired, powertrain active' },
  'KL-DEMO-0006': { year: 2020, make: 'Honda', model: 'Accord', vin: '1HGCV1F34LA000006', mileage: 61200, purchase_days_ago: 380, price: '28900.00', warranty: 'Used vehicle limited warranty' },
  'KL-DEMO-0007': { year: 2024, make: 'Kia', model: 'Telluride', vin: '5XYP5DHC1SG000007', mileage: 6400, purchase_days_ago: 210, price: '49800.00', warranty: 'Full factory warranty active' },
  'KL-DEMO-0008': { year: 2021, make: 'Toyota', model: 'Camry', vin: '4T1C11AK5MU000008', mileage: 44100, purchase_days_ago: 960, price: '31200.00', warranty: 'Powertrain warranty active' },
  'KL-DEMO-0009': { year: 2020, make: 'Tesla', model: 'Model 3', vin: '5YJ3E1EA7LF000009', mileage: 73000, purchase_days_ago: 1300, price: '42990.00', warranty: 'Resolved matter — archived' },
  'KL-DEMO-0010': { year: 2023, make: 'Mazda', model: 'CX-5', vin: 'JM3KFBCM2P0000010', mileage: 9800, purchase_days_ago: 260, price: '35400.00', warranty: 'Full factory warranty active' },
  'KL-DEMO-0011': { year: 2023, make: 'Audi', model: 'Q5', vin: 'WA1EAAFY1P0000011', mileage: 0, purchase_days_ago: 75, price: '52700.00', warranty: 'N/A — vehicle not delivered' },
  'KL-DEMO-0012': { year: 2022, make: 'BMW', model: 'X3', vin: '5UX53DP07N0000012', mileage: 28700, purchase_days_ago: 150, price: '47900.00', warranty: 'CPO warranty active — disputed' },
}

export const WORKFLOWS = [
  {
    name: 'New Client Intake Agent', trigger: 'Manual start or new client form submission',
    description: 'Captures client information, creates an intake record, checks required fields, flags missing information, and prepares case creation for authorized review.',
    steps: [
      { name: 'Capture client information', type: 'collect' },
      { name: 'Create intake record', type: 'write' },
      { name: 'Check required fields', type: 'validate' },
      { name: 'Flag missing information', type: 'review' },
      { name: 'Create case after authorized review', type: 'approval' },
    ],
  },
  {
    name: 'Document Processing Agent', trigger: 'New document upload',
    description: 'Receives uploaded documents, extracts text, classifies the document type, extracts important information, links the document to a case, and flags uncertain content for review.',
    steps: [
      { name: 'Receive uploaded document', type: 'collect' },
      { name: 'Extract document text', type: 'process' },
      { name: 'Classify document type', type: 'process' },
      { name: 'Extract important information', type: 'process' },
      { name: 'Link document to case', type: 'write' },
      { name: 'Flag uncertain information for review', type: 'review' },
    ],
  },
  {
    name: 'Case Intelligence Agent', trigger: 'Manual start or weekly schedule',
    description: 'Retrieves permitted case records, analyzes evidence, creates a case summary, generates a chronological timeline, identifies missing documents, and saves findings for attorney review.',
    steps: [
      { name: 'Retrieve permitted case records', type: 'collect' },
      { name: 'Analyze evidence', type: 'process' },
      { name: 'Create case summary', type: 'generate' },
      { name: 'Generate chronological timeline', type: 'generate' },
      { name: 'Identify missing documents', type: 'process' },
      { name: 'Save findings for attorney review', type: 'approval' },
    ],
  },
  {
    name: 'Client Communication Agent', trigger: 'Communication task created or schedule',
    description: 'Identifies communication tasks, drafts client emails, creates follow-up reminders, and submits messages for attorney approval before anything is sent.',
    steps: [
      { name: 'Identify communication tasks', type: 'collect' },
      { name: 'Draft client emails', type: 'generate' },
      { name: 'Create follow-up reminders', type: 'write' },
      { name: 'Submit messages for approval', type: 'approval' },
    ],
  },
  {
    name: 'Case Review Agent', trigger: 'Manual start or weekly schedule',
    description: 'Reviews case activity, identifies incomplete tasks, summarizes outstanding issues, and generates an internal review report for the assigned attorney.',
    steps: [
      { name: 'Review case activity', type: 'collect' },
      { name: 'Identify incomplete tasks', type: 'process' },
      { name: 'Summarize outstanding issues', type: 'generate' },
      { name: 'Generate internal review report', type: 'approval' },
    ],
  },
]

export function eventsFor(caseNumber: string): Array<{ event_days_ago: number; event_type: string; title: string; description: string; source: string }> {
  if (caseNumber === 'KL-DEMO-0001') {
    return [
      { event_days_ago: 500, event_type: 'purchase', title: 'Vehicle purchase', description: 'Client purchased 2023 Tesla Model Y for $52,990 from Capital EV Motors.', source: 'Purchase Agreement.pdf' },
      { event_days_ago: 470, event_type: 'defect_reported', title: 'Steering rack noise first reported', description: 'Client reported clunking noise from front steering rack at low speed turns.', source: 'Client Intake Form' },
      { event_days_ago: 421, event_type: 'repair_attempt', title: 'Repair attempt 1 — steering noise', description: 'Service center inspected steering rack; no fault found. Vehicle kept 2 days.', source: 'Repair Order 8841.pdf' },
      { event_days_ago: 380, event_type: 'defect_reported', title: 'Battery drain reported', description: 'Client reported overnight range loss of 12-18%.', source: 'Client Email 03-12' },
      { event_days_ago: 355, event_type: 'repair_attempt', title: 'Repair attempt 2 — battery diagnostics', description: 'Battery pack software updated. Issue recurred within two weeks.', source: 'Repair Order 9012.pdf' },
      { event_days_ago: 300, event_type: 'defect_reported', title: 'Suspension clunking reported', description: 'Rear suspension clunk over bumps at highway speed.', source: 'Repair Order 9155.pdf' },
      { event_days_ago: 288, event_type: 'repair_attempt', title: 'Repair attempt 3 — suspension', description: 'Rear sway bar links replaced. Noise returned after 300 miles.', source: 'Repair Order 9155.pdf' },
      { event_days_ago: 240, event_type: 'repair_attempt', title: 'Repair attempt 4 — steering and battery', description: 'Steering rack assembly replaced; battery module firmware re-flashed. Both issues persisted.', source: 'Repair Order 9340.pdf' },
      { event_days_ago: 190, event_type: 'correspondence', title: 'Manufacturer case opened', description: 'Manufacturer opened a regional case number and scheduled an inspection.', source: 'Email correspondence' },
      { event_days_ago: 165, event_type: 'inspection', title: 'Manufacturer inspection completed', description: 'Manufacturer field inspector examined the vehicle; report not yet released to client.', source: 'Inspection Summary.pdf' },
      { event_days_ago: 64, event_type: 'intake', title: 'Client retained Knight Law Group', description: 'Intake completed, engagement letter signed, case opened.', source: 'Engagement Letter.pdf' },
      { event_days_ago: 30, event_type: 'evidence', title: 'Inspection report received', description: 'Third-party inspection confirmed steering rack abnormal play and battery cell imbalance.', source: 'Inspection Report.pdf' },
      { event_days_ago: 14, event_type: 'analysis', title: 'AI case analysis generated', description: 'Case Intelligence Agent produced first structured analysis for attorney review.', source: 'AI Workspace' },
      { event_days_ago: 3, event_type: 'correspondence', title: 'Follow-up sent to manufacturer', description: 'Firm requested the manufacturer inspection report and repair history in writing.', source: 'Outgoing Letter' },
    ]
  }
  // Generic timeline for the other demo cases
  return [
    { event_days_ago: 45, event_type: 'intake', title: 'Case opened', description: 'Client intake completed and case created.', source: 'Intake Record' },
    { event_days_ago: 40, event_type: 'evidence', title: 'Purchase documents received', description: 'Purchase agreement and warranty booklet uploaded.', source: 'Documents' },
    { event_days_ago: 28, event_type: 'defect_reported', title: 'First defect report documented', description: 'Client reported the primary defect complaint in writing.', source: 'Client Correspondence' },
    { event_days_ago: 18, event_type: 'repair_attempt', title: 'Repair visit documented', description: 'Authorized service visit completed; issue reported as unresolved.', source: 'Repair Order' },
    { event_days_ago: 5, event_type: 'analysis', title: 'AI analysis run', description: 'Case Intelligence Agent summary generated for attorney review.', source: 'AI Workspace' },
  ]
}

export const INTEGRATIONS = [
  { name: 'Email', category: 'Communication', description: 'Send and track client email directly from the workspace.', status: 'not_connected', config_note: 'Requires SMTP or provider OAuth connection before any real sending is enabled.' },
  { name: 'Google Drive', category: 'Document Storage', description: 'Sync case documents from firm Drive folders.', status: 'not_connected', config_note: 'OAuth connection required. Demo documents are stored in the workspace database.' },
  { name: 'Microsoft 365', category: 'Document Storage', description: 'Connect OneDrive and SharePoint matter folders.', status: 'not_connected', config_note: 'OAuth connection required.' },
  { name: 'Calendar', category: 'Scheduling', description: 'Sync court dates, deadlines, and client meetings.', status: 'not_connected', config_note: 'Two-way calendar sync available after configuration.' },
  { name: 'CRM', category: 'Client Management', description: 'Keep client records aligned with the firm CRM.', status: 'not_connected', config_note: 'Requires API credentials from the CRM administrator.' },
  { name: 'NetDocuments', category: 'Document Management', description: 'Authoritative legal document repository with per-user OAuth and ethical walls.', status: 'not_connected', config_note: 'Requires NetDocuments OAuth client credentials and cabinet configuration.' },
  { name: 'Slack', category: 'Communication', description: 'Send matter updates, approval alerts, and intake notifications to firm Slack channels.', status: 'not_connected', config_note: 'Requires Slack OAuth app credentials configured server-side before connecting.' },
  { name: 'Document Storage', category: 'Document Storage', description: 'Retool-managed file storage for case documents.', status: 'demo', config_note: 'Demo mode: uploaded files are tracked as records; binaries are not persisted.' },
  { name: 'AI Model Provider', category: 'AI', description: 'LLM provider used for case analysis, drafting, and the command center.', status: 'connected', config_note: 'Retool-managed OpenAI provider is configured for this workspace. Key is stored server-side.' },
  { name: 'MCP Connector', category: 'AI & Protocol', description: 'Expose LawFirm OS over Streamable HTTP MCP URL so Claude and external AI clients can connect.', status: 'not_connected', config_note: 'Copy the Workspace MCP Server URL below to connect Claude or other MCP clients.' },
  { name: 'Legal Research Provider', category: 'Research', description: 'Verified statutory and case-law research.', status: 'not_connected', config_note: 'No verified research API is connected. Research results in this demo are clearly labeled simulated.' },
]
