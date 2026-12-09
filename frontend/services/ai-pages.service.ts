// Live (Supabase) implementations for the AI pages: Case Intelligence,
// Legal Research, Document Generation, Client Communications, Document
// Intelligence and Agent Workflows. Each function takes the same params and
// returns the same shape as the matching demo endpoint in backend/, so the
// pages work unchanged in both modes.
//
// AI work runs as an agent run (agent_executions) that the agent-worker Edge
// Function carries out as the signed-in user. Drafts and emails the agents
// write land as drafts or in the Approval Center; nothing is sent or filed.
// RLS and the database guards decide every read and write.
import { supabase } from '../lib/supabase'
import { dataOrganization } from '../lib/live'
import { friendlyError } from './team.service'
import { agentsService, type AgentRun, type AgentSummary } from './agents.service'
import { documentService } from './document.service'
import type {
  AnalysisResult, CaseDetail, CommunicationRow, DocumentRow, DraftRow, EntityRow, ResearchResultData, ResearchRow,
  WorkflowExecutionRow, WorkflowRow,
} from '../lib/api-types'
import type { Tables } from '../types/database.types'

type Result<T> = T | { error: string }
type Params = Record<string, unknown>

function sb() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}
function org(): string {
  const id = dataOrganization()
  if (!id) throw new Error('No active organization. Accept an invitation or ask an administrator for access.')
  return id
}
const err = (e: unknown) => ({ error: friendlyError(e) })
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const optStr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const caseIdOf = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v).trim()
  return s && s !== 'none' ? s : null
}
const isError = (v: unknown): v is { error: string } => Boolean(v && typeof v === 'object' && 'error' in v)

// ---------------------------------------------------------------------------
// Agent runs
// ---------------------------------------------------------------------------
let agentCache: { org: string; agents: AgentSummary[] } | null = null

async function agentByKey(key: string): Promise<Result<AgentSummary>> {
  const organizationId = org()
  if (!agentCache || agentCache.org !== organizationId) {
    const list = await agentsService.listAgents()
    if (isError(list)) return list
    agentCache = { org: organizationId, agents: list }
  }
  const agent = agentCache.agents.find((a) => a.key === key)
  if (!agent) return { error: 'This AI agent is not installed for your organization.' }
  if (!agent.enabled) return { error: `${agent.name} is turned off for your organization.` }
  return agent
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Starts an agent run and waits until it finishes. A run that stops for an
 * approval counts as finished: its draft is saved and waiting for a decision.
 */
export async function runAgentAndWait(
  key: string,
  p: { caseId?: string | null; input: Record<string, unknown> },
  timeoutMs = 240_000,
): Promise<Result<AgentRun>> {
  const agent = await agentByKey(key)
  if (isError(agent)) return agent
  const started = await agentsService.startRun({ agentId: agent.id, caseId: p.caseId ?? null, input: p.input })
  if (isError(started)) return started
  const deadline = Date.now() + timeoutMs
  let run = started
  while (run.status === 'queued' || run.status === 'running') {
    if (Date.now() > deadline) {
      return { error: `${agent.name} is still working. The result will appear under Agent Workflows when it finishes.` }
    }
    await sleep(2500)
    const next = await agentsService.getRun(run.id)
    if (isError(next)) return next
    run = next
  }
  if (run.status === 'failed') return { error: run.error || `${agent.name} could not finish this run.` }
  if (run.status === 'cancelled') return { error: 'The run was cancelled.' }
  return run
}

async function caseNumbers(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))]
  if (!unique.length) return new Map()
  const { data } = await sb().from('cases').select('id, case_number').in('id', unique)
  return new Map((data ?? []).map((c) => [c.id, c.case_number]))
}

async function names(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))]
  if (!unique.length) return new Map()
  const { data } = await sb().from('profiles').select('id, full_name, email').in('id', unique)
  return new Map((data ?? []).map((p) => [p.id, p.full_name || p.email || 'Team member']))
}

// ---------------------------------------------------------------------------
// Case Intelligence
// ---------------------------------------------------------------------------
export async function runCaseAnalysis(p: Params) {
  try {
    const caseId = caseIdOf(p.caseId)
    if (!caseId) return { error: 'caseId is required' }
    const input: Record<string, unknown> = {}
    if (optStr(p.focus)) input.focus = optStr(p.focus)
    const run = await runAgentAndWait('case_intelligence', { caseId, input })
    if (isError(run)) return run
    return { ok: true, runId: run.id, analysis: run.result as AnalysisResult, structured: true }
  } catch (e) { return err(e) }
}

/** The latest finished Case Intelligence run for a matter, in the CaseDetail shape. */
export async function latestAnalysisFor(caseId: string): Promise<CaseDetail['latestAnalysis']> {
  const agent = await agentByKey('case_intelligence')
  if (isError(agent)) return null
  const { data } = await sb().from('agent_executions')
    .select('id, status, output, created_at, finished_at')
    .eq('case_id', caseId).eq('agent_id', agent.id).eq('status', 'succeeded')
    .order('created_at', { ascending: false }).limit(1)
  const r = data?.[0]
  const result = (r?.output as { result?: AnalysisResult } | null)?.result
  if (!r || !result) return null
  return {
    id: r.id, run_type: 'case_analysis', agent_name: agent.name, status: r.status,
    output: JSON.stringify(result), output_summary: result.case_overview?.slice(0, 200) ?? '',
    model: 'Claude', created_at: r.finished_at ?? r.created_at,
  }
}

// ---------------------------------------------------------------------------
// Legal Research
// ---------------------------------------------------------------------------
type ResearchOutput = {
  question: string; summary: string
  findings: Array<{ point: string; sources: string[]; confidence: string }>
  authorities_to_verify: Array<{ topic: string; why_relevant: string }>
  open_questions: string[]
}

const RESEARCH_NOTICE =
  'Claude answered from general legal knowledge and this matter\'s records. No legal research database is connected, so no statute, regulation or case citation here has been checked. Verify every authority through an approved research service before relying on it.'

function toResearchResult(out: ResearchOutput, jurisdiction: string, caseType: string): ResearchResultData {
  return {
    simulated: false,
    label: 'AI research · unverified',
    notice: RESEARCH_NOTICE,
    query: out.question,
    jurisdiction,
    caseType,
    topic_areas: (out.authorities_to_verify ?? []).map((a) => ({ area: a.topic, guidance: a.why_relevant })),
    suggested_research_questions: out.open_questions ?? [],
    disclaimer: 'Not legal advice. An attorney must verify every authority before it is used.',
    summary: out.summary,
    findings: out.findings ?? [],
  }
}

export async function generateResearch(p: Params) {
  try {
    const question = str(p.query)
    if (question.length < 10) return { error: 'Ask a complete research question (at least 10 characters)' }
    const jurisdiction = str(p.jurisdiction) || 'California'
    const caseType = str(p.caseType) || 'Lemon Law'
    const run = await runAgentAndWait('legal_research', {
      caseId: caseIdOf(p.caseId),
      input: { question, jurisdiction, case_type: caseType },
    })
    if (isError(run)) return run
    return { ok: true, runId: run.id, result: toResearchResult(run.result as ResearchOutput, jurisdiction, caseType) }
  } catch (e) { return err(e) }
}

export async function listResearch(): Promise<Result<{ rows: ResearchRow[] }>> {
  try {
    const agent = await agentByKey('legal_research')
    if (isError(agent)) return { rows: [] }
    const runs = await agentsService.listRuns({ agentId: agent.id, limit: 30 })
    if (isError(runs)) return runs
    const numbers = await caseNumbers(runs.map((r) => r.caseId))
    return {
      rows: runs.map((r) => {
        const input = (r.input ?? {}) as { question?: string }
        const out = r.result as ResearchOutput | null
        return {
          id: r.id, input_summary: input.question ?? 'Research question', simulated: false,
          output_summary: out?.summary ?? (r.status === 'failed' ? r.error ?? 'Failed' : r.status),
          created_at: r.createdAt, case_number: r.caseId ? numbers.get(r.caseId) ?? null : null,
        }
      }),
    }
  } catch (e) { return err(e) }
}

// ---------------------------------------------------------------------------
// Document Generation (drafts are documents of kind 'draft')
// ---------------------------------------------------------------------------
export async function generateDraft(p: Params) {
  try {
    const caseId = caseIdOf(p.caseId)
    const docType = str(p.docType)
    if (!caseId || !docType) return { error: 'Case and document type are required' }
    const input: Record<string, unknown> = { document_type: docType, submit_for_approval: false }
    if (optStr(p.tone)) input.tone = optStr(p.tone)
    if (optStr(p.template)) input.template = optStr(p.template)
    if (optStr(p.instructions)) input.instructions = optStr(p.instructions)
    const run = await runAgentAndWait('document_drafting', { caseId, input })
    if (isError(run)) return run
    const out = run.result as { title: string; content: string; gaps: string[] }
    const numbers = await caseNumbers([caseId])
    return {
      ok: true, runId: run.id, draftId: run.artifacts.document_id, content: out.content, title: out.title,
      gaps: out.gaps ?? [], caseNumber: numbers.get(caseId) ?? '', docType,
    }
  } catch (e) { return err(e) }
}

type DraftDbRow = Pick<Tables<'documents'>, 'id' | 'case_id' | 'category' | 'title' | 'status' | 'created_by' | 'created_at' | 'updated_at' | 'content'>

async function draftRows(caseId: string | null): Promise<DraftDbRow[]> {
  let q = sb().from('documents')
    .select('id, case_id, category, title, status, created_by, created_at, updated_at, content')
    .eq('organization_id', org()).eq('kind', 'draft')
  if (caseId) q = q.eq('case_id', caseId)
  const { data, error } = await q.order('updated_at', { ascending: false }).limit(50)
  if (error) throw error
  return data ?? []
}

export async function listDrafts(p: Params): Promise<Result<{ rows: DraftRow[] }>> {
  try {
    const rows = await draftRows(caseIdOf(p.caseId))
    const [numbers, people] = await Promise.all([caseNumbers(rows.map((r) => r.case_id)), names(rows.map((r) => r.created_by))])
    return {
      rows: rows.map((d) => ({
        id: d.id, case_id: d.case_id ?? '', doc_type: d.category ?? 'Draft', title: d.title, status: d.status,
        created_by: d.created_by ? people.get(d.created_by) ?? 'Team member' : 'LawFirm OS AI',
        created_at: d.created_at, updated_at: d.updated_at, preview: (d.content ?? '').slice(0, 200),
        case_number: d.case_id ? numbers.get(d.case_id) ?? '' : '', content: d.content ?? '',
      })),
    }
  } catch (e) { return err(e) }
}

/** The matter's drafts in the CaseDetail shape. */
export async function draftsFor(caseId: string): Promise<CaseDetail['drafts']> {
  const rows = await draftRows(caseId)
  return rows.map((d) => ({ id: d.id, doc_type: d.category ?? 'Draft', title: d.title, content: d.content ?? '', status: d.status, updated_at: d.updated_at }))
}

/**
 * Saves a draft and, when asked, submits it to the Approval Center. A draft
 * that is pending or decided goes back to draft first, which withdraws its
 * open approval request; the edited version needs a new approval.
 */
export async function saveDraft(p: Params) {
  try {
    const content = typeof p.content === 'string' ? p.content : ''
    if (!content.trim()) return { error: 'Draft content is required' }
    const submit = p.submitForApproval === true
    const status = submit ? 'pending_approval' : 'draft'
    const draftId = optStr(p.draftId)
    const docType = str(p.docType) || 'Case Summary'
    const title = (str(p.title) || `${docType} draft`).slice(0, 300)

    if (draftId) {
      const { data: existing, error } = await sb().from('documents').select('id, status').eq('id', draftId).maybeSingle()
      if (error) return err(error)
      if (!existing) return { error: 'Draft not found, or you do not have access to it' }
      if (existing.status !== 'draft') {
        const back = await sb().from('documents').update({ status: 'draft' }).eq('id', draftId).select('id')
        if (back.error) return err(back.error)
        if (!back.data?.length) return { error: 'You do not have permission to edit this draft' }
      }
      const upd = await sb().from('documents').update({ title, content, category: docType.slice(0, 100), status }).eq('id', draftId).select('id')
      if (upd.error) return err(upd.error)
      if (!upd.data?.length) return { error: 'You do not have permission to edit this draft' }
      return { ok: true, draftId, status }
    }

    const caseId = caseIdOf(p.caseId)
    if (!caseId) return { error: 'caseId is required to save a new draft' }
    const ai = p.aiGenerated === true
    const ins = await sb().from('documents').insert({
      organization_id: org(), case_id: caseId, kind: 'draft', title, content, category: docType.slice(0, 100),
      mime_type: 'text/markdown', status, source: ai ? 'ai' : 'upload', ai_generated: ai,
    }).select('id').single()
    if (ins.error) return err(ins.error)
    return { ok: true, draftId: ins.data.id, status }
  } catch (e) { return err(e) }
}

// ---------------------------------------------------------------------------
// Client Communications
// ---------------------------------------------------------------------------
export async function listCommunications(p: Params): Promise<Result<{ rows: CommunicationRow[] }>> {
  try {
    let q = sb().from('communications')
      .select(
        'id, case_id, client_id, direction, channel, subject, body, status, created_by, ai_generated, created_at, ' +
        'send_via, from_address, to_address, cc_address, bcc_address, sent_at, external_message_id, provider_thread_id, ' +
        'error, send_result_unknown, attachments, client:clients(display_name)',
      )
      .eq('organization_id', org())
    const caseId = caseIdOf(p.caseId)
    if (caseId) q = q.eq('case_id', caseId)
    if (p.status && p.status !== 'all') q = q.eq('status', String(p.status) as Tables<'communications'>['status'])
    const { data, error } = await q.order('created_at', { ascending: false }).limit(150)
    if (error) return err(error)
    const rows = (data ?? []) as unknown as Array<
      Omit<CommunicationRow, 'case_id' | 'case_number' | 'client_name' | 'attachments'> & {
        case_id: string | null
        attachments: unknown
        client: { display_name: string } | null
      }
    >
    const [numbers, people] = await Promise.all([caseNumbers(rows.map((r) => r.case_id)), names(rows.map((r) => r.created_by))])
    return {
      rows: rows.map(({ client, attachments, ...m }) => ({
        ...m,
        case_id: m.case_id ?? '',
        attachments: Array.isArray(attachments) ? (attachments as CommunicationRow['attachments']) : [],
        created_by: m.created_by ? people.get(m.created_by) ?? 'Team member' : null,
        case_number: m.case_id ? numbers.get(m.case_id) ?? '' : '',
        client_name: client?.display_name ?? '—',
      })),
    }
  } catch (e) { return err(e) }
}

export async function recordInboundEmail(p: {
  caseId: string
  fromAddress: string
  toAddress?: string
  subject: string
  body: string
}): Promise<Result<{ id: string }>> {
  try {
    const caseId = caseIdOf(p.caseId)
    if (!caseId) return { error: 'Select a case first' }
    const subject = p.subject.trim()
    const body = p.body.trim()
    const fromAddress = p.fromAddress.trim()
    if (!fromAddress) return { error: 'Sender email address is required' }
    if (!subject) return { error: 'Subject is required' }
    if (!body) return { error: 'Message body is required' }

    const { data, error } = await sb()
      .from('communications')
      .insert({
        organization_id: org(),
        case_id: caseId,
        channel: 'email',
        direction: 'inbound',
        status: 'received',
        from_address: fromAddress,
        to_address: p.toAddress?.trim() || null,
        subject,
        body,
      })
      .select('id')
      .single()

    if (error) return err(error)
    return { id: data.id }
  } catch (e) { return err(e) }
}

export async function createCommunication(p: Params) {
  try {
    const caseId = caseIdOf(p.caseId)
    if (!caseId) return { error: 'Select a case first' }
    const purpose = str(p.task)
    if (purpose.length < 10) return { error: 'Describe what the message should say' }
    const input: Record<string, unknown> = { purpose, submit_for_approval: p.submitForApproval === true }
    if (optStr(p.subject)) input.subject = optStr(p.subject)
    const run = await runAgentAndWait('client_communication', { caseId, input })
    if (isError(run)) return run
    const out = run.result as { subject: string; body: string; gaps: string[] }
    return {
      ok: true, runId: run.id, communicationId: run.artifacts.communication_id,
      subject: out.subject, body: out.body, gaps: out.gaps ?? [],
      status: p.submitForApproval === true ? 'pending_approval' : 'draft',
      toAddress: run.artifacts.to_address ?? null, simulatedSending: false,
    }
  } catch (e) { return err(e) }
}

// ---------------------------------------------------------------------------
// Document Intelligence
// ---------------------------------------------------------------------------
type DocDbRow = Pick<Tables<'documents'>,
  'id' | 'case_id' | 'title' | 'kind' | 'category' | 'size_bytes' | 'created_at' | 'ingest_status' | 'ingest_error' |
  'status' | 'review_status' | 'extracted' | 'file_name' | 'mime_type' | 'page_count'>

export const DOCUMENT_COLUMNS =
  'id, case_id, title, kind, category, size_bytes, created_at, ingest_status, ingest_error, status, review_status, extracted, file_name, mime_type, page_count'

type Extraction = {
  document_type?: string; summary?: string
  key_dates?: Array<{ date: string; description: string; page: number | null }>
  parties?: Array<{ name: string; role: string }>
  vehicle?: { vin: string | null; mileage: number | null; description: string | null }
  amounts?: Array<{ label: string; amount: number; currency: string }>
  flags?: string[]
}
const extractionOf = (d: Pick<DocDbRow, 'extracted'>) =>
  ((d.extracted ?? {}) as { agent_extraction?: Extraction }).agent_extraction ?? null

/** The page's processing states from the ingest pipeline's real state. */
function processingStatus(d: DocDbRow): string {
  if (d.status === 'failed' || d.ingest_status === 'failed') return 'failed'
  if (d.status === 'processing' || d.ingest_status === 'queued' || d.ingest_status === 'processing') return 'processing'
  if (d.ingest_status === 'skipped') return 'needs_review'
  if (d.ingest_status === 'embedded') return 'processed'
  return 'uploaded'
}

function extractedInfo(d: DocDbRow): string | null {
  const x = extractionOf(d)
  if (x?.summary) return x.summary
  if (d.ingest_status === 'failed') return d.ingest_error ? `Text extraction failed: ${d.ingest_error}` : 'Text extraction failed'
  if (d.ingest_status === 'skipped') return 'No readable text was found, even with image reading. Review it manually.'
  if (d.ingest_status === 'embedded') return `Text indexed for AI search${d.page_count ? ` (${d.page_count} pages)` : ''}. Run Summarize to extract details.`
  return null
}

function fileType(d: DocDbRow): string {
  const ext = (d.file_name ?? '').split('.').pop()?.toLowerCase() ?? ''
  if (ext && ext.length <= 5 && ext !== (d.file_name ?? '').toLowerCase()) return ext
  if (d.mime_type?.startsWith('image/')) return 'image'
  return d.kind
}

export function toDocumentRow(d: DocDbRow, extra: { case_number?: string; client_name?: string } = {}): DocumentRow {
  return {
    id: d.id, case_id: d.case_id ?? '', name: d.title, doc_type: fileType(d), category: d.category ?? 'Other',
    file_size: d.size_bytes, upload_date: d.created_at, processing_status: processingStatus(d),
    extracted_info: extractedInfo(d), review_status: d.review_status, ...extra,
  }
}

/** Details the document agent extracted, in the matter's entity list shape. */
export function entitiesFrom(docs: DocDbRow[]): EntityRow[] {
  const out: EntityRow[] = []
  for (const d of docs) {
    const x = extractionOf(d)
    if (!x) continue
    const push = (entity_type: string, entity_value: string, context: string | null) =>
      out.push({ id: `${d.id}:${out.length}`, entity_type, entity_value, context, confidence: 'AI extracted', document_name: d.title })
    for (const k of x.key_dates ?? []) push('date', k.date, k.description)
    for (const p of x.parties ?? []) push('party', p.name, p.role)
    if (x.vehicle?.vin) push('vin', x.vehicle.vin, x.vehicle.description)
    if (x.vehicle?.mileage != null) push('mileage', String(x.vehicle.mileage), x.vehicle.description)
    for (const a of x.amounts ?? []) push('amount', `${a.amount} ${a.currency}`, a.label)
  }
  return out
}

export async function listDocuments(p: Params) {
  try {
    let q = sb().from('documents').select(`${DOCUMENT_COLUMNS}, matter:cases(case_number, client:clients(display_name))`)
      .eq('organization_id', org()).eq('kind', 'upload')
    const caseId = caseIdOf(p.caseId)
    if (caseId) q = q.eq('case_id', caseId)
    if (p.category && p.category !== 'all') q = q.eq('category', String(p.category))
    if (p.reviewStatus && p.reviewStatus !== 'all') q = q.eq('review_status', String(p.reviewStatus))
    const search = str(p.search).replace(/[%_\\,()*]/g, ' ').trim()
    if (search) q = q.ilike('title', `%${search}%`)
    const { data, error } = await q.order('created_at', { ascending: false }).limit(100)
    if (error) return err(error)
    const raw = (data ?? []) as unknown as Array<DocDbRow & { matter: { case_number: string; client: { display_name: string } | null } | null }>
    let rows = raw.map(({ matter, ...d }) => toDocumentRow(d, { case_number: matter?.case_number ?? '', client_name: matter?.client?.display_name ?? '—' }))
    if (p.status && p.status !== 'all') rows = rows.filter((r) => r.processing_status === p.status)
    return {
      rows,
      facets: {
        categories: [...new Set(rows.map((r) => r.category))].sort(),
        statuses: [...new Set(rows.map((r) => r.processing_status))].sort(),
      },
    }
  } catch (e) { return err(e) }
}

export async function createDocument(p: Params) {
  try {
    const caseId = caseIdOf(p.caseId)
    if (!caseId) return { error: 'Select a case before uploading' }
    const file = p.file
    if (!(file instanceof File)) return { error: 'Choose a file to upload' }
    const up = await documentService.uploadAndIngest({
      organizationId: org(), caseId, file, title: optStr(p.name), category: optStr(p.category),
    })
    if (up.error || !up.data) return { error: up.error ?? 'Upload failed' }
    const ingest = up.data.ingest
    return {
      ok: true, documentId: up.data.documentId, simulated: false,
      processingStatus: ingest?.ingestStatus === 'embedded' ? 'processed' : ingest?.ingestStatus === 'skipped' ? 'needs_review' : ingest ? 'failed' : 'uploaded',
      ingestNote: ingest ? null : 'Uploaded. Text extraction did not start; use Process to retry.',
    }
  } catch (e) { return err(e) }
}

const AGENT_ACTIONS = new Set(['summarize', 'extract_dates', 'extract_entities', 'classify'])

export async function updateDocument(p: Params) {
  try {
    const documentId = optStr(p.documentId)
    if (!documentId) return { error: 'documentId is required' }
    const action = str(p.action) || 'reprocess'

    if (action === 'set_review_status') {
      const reviewStatus = str(p.reviewStatus)
      if (!['pending', 'reviewed', 'flagged'].includes(reviewStatus)) return { error: 'reviewStatus must be pending, reviewed, or flagged' }
      const { data, error } = await sb().from('documents').update({ review_status: reviewStatus }).eq('id', documentId).select('id')
      if (error) return err(error)
      if (!data?.length) return { error: 'You do not have permission to review this document' }
      return { ok: true, reviewStatus }
    }

    if (action === 'reprocess') {
      const res = await documentService.ingestDocument(documentId)
      if (res.error || !res.data) return { error: res.error ?? 'Processing failed' }
      return { ok: true, simulated: false, processingStatus: res.data.ingestStatus === 'embedded' ? 'processed' : res.data.ingestStatus === 'skipped' ? 'needs_review' : 'failed' }
    }

    if (AGENT_ACTIONS.has(action)) {
      // One document-processing run produces the summary, dates, parties,
      // amounts and classification together.
      const { data: doc, error } = await sb().from('documents').select('id, case_id, ingest_status').eq('id', documentId).maybeSingle()
      if (error) return err(error)
      if (!doc) return { error: 'Document not found, or you do not have access to it' }
      if (doc.ingest_status !== 'embedded') return { error: 'Process the document first so its text can be read.' }
      const run = await runAgentAndWait('document_processing', { caseId: doc.case_id, input: { document_id: documentId } })
      if (isError(run)) return run
      if (run.artifacts.extraction_saved === false) {
        return { error: 'The extraction finished but you do not have permission to save it to this document.' }
      }
      return { ok: true, simulated: false, runId: run.id, processingStatus: 'processed' }
    }

    return { error: 'Unsupported document action' }
  } catch (e) { return err(e) }
}

// ---------------------------------------------------------------------------
// Agent Workflows (the organization's agents and their runs)
// ---------------------------------------------------------------------------
const TOOL_STEPS: Record<string, string> = {
  get_case_summary: 'Read the matter summary',
  list_case_events: 'Review the timeline',
  list_case_tasks: 'Review open tasks',
  list_case_documents: 'List the matter documents',
  search_documents: 'Search document text',
  read_document: 'Read documents',
}
const APPROVAL_AGENTS = new Set(['document_drafting', 'client_communication'])
const CASE_AGENTS = new Set(['case_intelligence', 'document_drafting', 'client_communication', 'case_review'])

export type LiveWorkflowRow = WorkflowRow & { key: string; input_schema: unknown; requires_case: boolean }
export type LiveExecutionRow = WorkflowExecutionRow & { result: unknown; approval_id: string | null; case_id: string | null }

const RUN_STATUS: Record<string, string> = {
  queued: 'running', running: 'running', waiting_approval: 'awaiting_approval',
  succeeded: 'completed', failed: 'failed', cancelled: 'cancelled',
}

export async function listWorkflows() {
  try {
    const [agents, runs] = await Promise.all([agentsService.listAgents(), agentsService.listRuns({ limit: 50 })])
    if (isError(agents)) return agents
    if (isError(runs)) return runs
    agentCache = { org: org(), agents }
    const people = await names(runs.map((r) => r.requestedBy))
    const workflows: LiveWorkflowRow[] = agents.map((a) => {
      const mine = runs.filter((r) => r.agentId === a.id)
      const finished = mine.filter((r) => ['succeeded', 'failed', 'waiting_approval'].includes(r.status))
      const ok = finished.filter((r) => r.status !== 'failed').length
      const steps = [
        ...a.tools.map((t) => ({ name: TOOL_STEPS[t] ?? t.replace(/_/g, ' '), type: 'tool' })),
        { name: 'Write the structured result', type: 'model' },
        ...(APPROVAL_AGENTS.has(a.key) || a.requires_approval ? [{ name: 'Attorney approval', type: 'approval' }] : []),
      ]
      return {
        id: a.id, key: a.key, name: a.name, description: a.description ?? '',
        trigger: `Run on demand · ${a.effort} effort`, steps, status: a.enabled ? 'active' : 'paused',
        last_run_at: mine[0]?.createdAt ?? null, success_rate: finished.length ? String((ok / finished.length) * 100) : '0',
        input_schema: a.input_schema, requires_case: CASE_AGENTS.has(a.key),
      }
    })
    const executions: LiveExecutionRow[] = runs.map((r) => ({
      id: r.id, workflow_id: r.agentId, started_at: r.createdAt, finished_at: r.finishedAt,
      status: RUN_STATUS[r.status] ?? r.status,
      current_step: r.status === 'waiting_approval' ? 'Waiting in the Approval Center'
        : r.status === 'queued' ? 'Queued' : r.status === 'running' ? `Working · ${r.turns} model turn${r.turns === 1 ? '' : 's'}` : null,
      steps_detail: null, error: r.error, triggered_by: r.requestedBy ? people.get(r.requestedBy) ?? 'Team member' : null, workflow_name: r.agentName ?? 'Agent',
      result: r.result, approval_id: r.approvalId, case_id: r.caseId,
    }))
    return { workflows, executions }
  } catch (e) { return err(e) }
}

/** Starts a run without waiting; the history shows its progress. */
export async function runWorkflow(p: Params) {
  try {
    const agentId = optStr(p.workflowId)
    if (!agentId) return { error: 'Choose an agent' }
    const input = (p.input && typeof p.input === 'object' ? p.input : {}) as Record<string, unknown>
    const run = await agentsService.startRun({ agentId, caseId: caseIdOf(p.caseId), input })
    if (isError(run)) return run
    return { ok: true, executionId: run.id, status: RUN_STATUS[run.status] ?? run.status, started: true }
  } catch (e) { return err(e) }
}

export async function updateWorkflowExecution(p: Params) {
  try {
    const id = optStr(p.executionId)
    if (!id) return { error: 'executionId is required' }
    if (p.action !== 'cancel') return { error: 'Approve drafts in the Approval Center' }
    const res = await agentsService.cancelRun(id)
    if (isError(res)) return res
    return { ok: true, status: 'cancelled' }
  } catch (e) { return err(e) }
}

/** Documents a user can pick for the document agent, newest first. */
export async function documentChoices(caseId: string | null): Promise<Array<{ id: string; title: string }>> {
  let q = sb().from('documents').select('id, title').eq('organization_id', org()).eq('kind', 'upload').eq('ingest_status', 'embedded')
  if (caseId) q = q.eq('case_id', caseId)
  const { data } = await q.order('created_at', { ascending: false }).limit(50)
  return data ?? []
}
