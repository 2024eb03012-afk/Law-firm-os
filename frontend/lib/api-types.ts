// Typed contracts for backend function results consumed by the frontend.
// Ids are UUID strings in live (Supabase) mode and integers in local demo mode.
export type Id = string | number

export type CaseRow = { id: Id; case_number: string; case_type: string; status: string; priority: string; jurisdiction: string; description: string | null; intake_date: string }
export type ClientRow = { name: string; email: string | null; phone: string | null; notes: string | null }
export type VehicleRow = { year: number; make: string; model: string; vin: string; mileage: number; purchase_date: string; purchase_price: string; warranty_status: string }
export type DocRow = { id: Id; name: string; category: string; doc_type: string; processing_status: string; review_status: string; extracted_info: string | null }
export type EventRow = { id: Id; event_date: string; event_type: string; title: string; description: string | null; source: string | null }
export type TaskRow = { id: Id; title: string; status: string; priority: string; due_date: string; assigned_to: string | null }

export type OverviewData = {
  kpis: { activeCases: number; totalCases: number; newCasesThisMonth: number; documentsProcessed: number; pendingApprovals: number; aiTasksCompleted: number; tasksTotal: number }
  caseActivity: Array<{ id: Id; case_number: string; case_type: string; status: string; priority: string; last_updated: string; client: string; attorney: string }>
  aiFeed: Array<{ id: Id; run_type: string; agent_name: string; status: string; output_summary: string; created_at: string; case_number: string | null }>
  deadlines: Array<{ id: Id; title: string; priority: string; status: string; due_date: string; case_number: string; client: string }>
  agentPerformance: Array<{ agent_name: string; total_runs: number; completed: number; pending: number }>
  usageByAgent: Array<{ agent_name: string; tokens: number; cost: string }>
  aiCommunications: number
}

export type CaseListRow = {
  id: Id; case_number: string; case_type: string; status: string; priority: string
  intake_date: string; last_updated: string; client_name: string; attorney_name: string | null; vehicle: string
}

export type CaseListResult = {
  rows: CaseListRow[]
  total: number
  page: number
  pageSize: number
  pageCount: number
  facets: { caseTypes: string[]; statuses: string[] }
}

export type FullCase = CaseRow & {
  client_id: Id; attorney_id: Id; client_name: string; client_email: string | null
  client_phone: string | null; client_address: string | null; preferred_contact: string | null
  client_notes: string | null; attorney_name: string | null
}

export type DocumentRow = {
  id: Id; case_id: Id; name: string; doc_type: string; category: string
  file_size: number | null; upload_date: string; processing_status: string
  extracted_info: string | null; review_status: string; case_number?: string; client_name?: string
}

export type EntityRow = { id: Id; entity_type: string; entity_value: string; context: string | null; confidence: string; document_name: string }

export type CommunicationRow = {
  id: Id; case_id: Id; client_id?: Id | null; direction: string; channel: string; subject: string | null; body: string | null
  status: string; created_by: string | null; ai_generated: boolean; created_at: string
  send_via?: string | null; from_address?: string | null; to_address?: string | null
  cc_address?: string | null; bcc_address?: string | null; sent_at?: string | null
  external_message_id?: string | null; provider_thread_id?: string | null
  error?: string | null; send_result_unknown?: boolean
  attachments?: Array<{ document_id?: string; file_name?: string; mime_type?: string | null; size_bytes?: number }>
  case_number?: string; client_name?: string
}

export type CaseDetail = {
  case: FullCase
  vehicle: VehicleRow | null
  documents: DocumentRow[]
  entities: EntityRow[]
  events: EventRow[]
  tasks: Array<{ id: Id; title: string; description: string | null; assigned_to: string | null; status: string; priority: string; due_date: string; created_by: string; created_at: string }>
  communications: CommunicationRow[]
  activity: Array<{ id: Id; actor: string; action: string; details: string; created_at: string }>
  latestAnalysis: { id: Id; run_type: string; agent_name: string; status: string; output: string; output_summary: string; model: string; created_at: string } | null
  drafts: Array<{ id: Id; doc_type: string; title: string; content: string; status: string; updated_at: string }>
  /** Live mode only: people who can be assigned tasks on this matter. */
  assignees?: Array<{ id: string; name: string }>
}

export type AnalysisResult = {
  case_overview: string
  key_facts: Array<{ fact: string; source: string; source_backed: boolean }>
  evidence: { available: Array<{ item: string; source: string }>; missing: Array<{ item: string; why_it_matters: string }> }
  timeline: Array<{ date: string; event: string; source: string }>
  potential_issues: Array<{ issue: string; type: string; detail: string }>
  recommended_next_steps: Array<{ step: string; rationale: string; requires_approval: boolean }>
}

export type WorkflowRow = {
  id: Id; name: string; description: string; trigger: string; steps: Array<{ name: string; type: string }>
  status: string; last_run_at: string | null; success_rate: string
}

export type WorkflowExecutionRow = {
  id: Id; workflow_id: Id; started_at: string; finished_at: string | null; status: string
  current_step: string | null; steps_detail: Array<{ name: string; type: string; state: string; note?: string }> | null
  error: string | null; triggered_by: string | null; workflow_name: string
}

export type ApprovalRow = {
  id: Id; item_name: string; item_type: string; case_id: Id; created_by: string | null; agent_name: string | null
  priority: string; status: string; preview: string | null; content: string | null; created_at: string
  resolved_at: string | null; resolved_by: string | null; resolution_note: string | null
  case_number: string; client_name: string
}

export type AnalyticsData = {
  demoNotice: string
  kpis: {
    totalCases: number; closedWon: number; aiTasksCompleted: number; humanReviewRate: number
    pendingApprovals: number; workflowSuccessRate: number
    /** null when not measured (live mode); demo mode returns modeled estimates */
    estHoursSaved: number | null
    avgDocProcessingHours: number | null
    estCostPerCase: number | null
  }
  usageByDay: Array<{ usage_date: string; tokens: number; cost: string }>
  usageByAgent: Array<{ agent_name: string; runs: number; tokens: number; cost: string }>
  modelSplit: Array<{ model: string; runs: number; tokens: number; cost?: string | number }>
  workflowStats: { total: number; completed: number; failed: number; awaiting: number }
}

export type IntegrationRow = {
  id: Id; name: string; category: string; description: string; status: string
  last_synced: string | null; config_note: string | null
}

export type UserRow = { id: Id; name: string; email: string; role: string; title: string | null; active: boolean; created_at: string }

export type DraftRow = {
  id: Id; case_id: Id; doc_type: string; title: string; status: string; created_by: string
  created_at: string; updated_at: string; preview: string; case_number: string
  /** Live mode: the full draft text, so a saved draft can be reopened. */
  content?: string
}

export type ResearchResultData = {
  simulated: boolean; label: string; notice: string; query: string; jurisdiction: string; caseType: string
  topic_areas: Array<{ area: string; guidance: string }>
  suggested_research_questions: string[]
  disclaimer: string
  /** Live mode (Claude research agent) only */
  summary?: string
  findings?: Array<{ point: string; sources: string[]; confidence: string }>
}

export type ResearchRow = { id: Id; input_summary: string; output_summary: string; created_at: string; simulated: boolean; case_number: string | null }
