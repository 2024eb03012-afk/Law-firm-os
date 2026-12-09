// Live (Supabase) implementations of the core workspace endpoints: cases,
// case detail, tasks, timeline, approvals, overview, analytics and the team
// list. Each function takes the same params and returns the same shape as the
// matching demo endpoint in backend/, so pages work unchanged in both modes.
//
// Every query runs as the signed-in user: RLS decides which rows come back
// and the database guards decide which writes succeed. Nothing here is a
// security boundary; it is a convenience layer over the API.
import { supabase } from '../lib/supabase'
import { dataOrganization } from '../lib/live'
import { friendlyError } from './team.service'
import { DOCUMENT_COLUMNS, draftsFor, entitiesFrom, latestAnalysisFor, toDocumentRow } from './ai-pages.service'
import type {
  AnalyticsData, ApprovalRow, CaseDetail, CaseListResult, CaseListRow, CommunicationRow, DocumentRow, OverviewData, UserRow,
} from '../lib/api-types'
import type { CasePriority, CaseStatus, TablesInsert, TablesUpdate, TaskStatus } from '../types/database.types'

type Result<T> = T | { error: string }
type Params = Record<string, unknown>

const CASE_STATUSES: CaseStatus[] = ['intake', 'active', 'under_review', 'demand_sent', 'settlement_discussions', 'litigation', 'closed_won', 'closed_lost']
const PRIORITIES: CasePriority[] = ['low', 'medium', 'high']
const TASK_STATUSES: TaskStatus[] = ['open', 'in_progress', 'blocked', 'done', 'cancelled']
const CLOSED: CaseStatus[] = ['closed_won', 'closed_lost']
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/
const CHANGES_REQUESTED = 'Changes requested'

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
const optStr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const optNum = (v: unknown) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v))
const like = (term: string) => term.replace(/[%_\\,()*]/g, ' ').trim()
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)

/** Display names for profile ids the caller may see (colleagues). */
async function namesFor(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))]
  if (!unique.length) return new Map()
  const { data } = await sb().from('profiles').select('id, full_name, email').in('id', unique)
  return new Map((data ?? []).map((p) => [p.id, p.full_name || p.email || 'Workspace user']))
}

type CaseListViewRow = {
  id: string; case_number: string; case_type: string; status: string; priority: string; intake_date: string | null
  updated_at: string; client_name: string | null; attorney_name: string | null; vehicle: string | null
}

function toListRow(r: CaseListViewRow): CaseListRow {
  return {
    id: r.id, case_number: r.case_number, case_type: r.case_type, status: r.status, priority: r.priority,
    intake_date: r.intake_date ?? '', last_updated: r.updated_at, client_name: r.client_name ?? '—',
    attorney_name: r.attorney_name, vehicle: r.vehicle ?? '',
  }
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------
const SORT_COLUMN: Record<string, string> = {
  case_number: 'case_number', last_updated: 'updated_at', priority: 'priority', status: 'status', intake_date: 'intake_date',
}

export async function listCases(p: Params): Promise<Result<CaseListResult>> {
  try {
    const organizationId = org()
    const page = Math.max(1, Number(p.page ?? 1))
    const pageSize = Math.min(50, Math.max(5, Number(p.pageSize ?? 8)))
    let q = sb().from('case_list').select('id, case_number, case_type, status, priority, intake_date, updated_at, client_name, attorney_name, vehicle', { count: 'exact' })
      .eq('organization_id', organizationId)
    if (p.status && p.status !== 'all') q = q.eq('status', p.status as CaseStatus)
    if (p.priority && p.priority !== 'all') q = q.eq('priority', p.priority as CasePriority)
    if (p.caseType && p.caseType !== 'all') q = q.eq('case_type', String(p.caseType))
    if (p.attorneyId) q = q.eq('lead_attorney_id', String(p.attorneyId))
    const term = like(str(p.search))
    if (term) q = q.or(`case_number.ilike.%${term}%,client_name.ilike.%${term}%,vehicle.ilike.%${term}%,vin.ilike.%${term}%`)
    const sort = SORT_COLUMN[String(p.sort ?? 'last_updated')] ?? 'updated_at'
    q = q.order(sort, { ascending: p.dir === 'asc', nullsFirst: false }).range((page - 1) * pageSize, page * pageSize - 1)

    const [rows, facets] = await Promise.all([
      q,
      sb().from('case_list').select('case_type, status').eq('organization_id', organizationId).limit(1000),
    ])
    if (rows.error) return err(rows.error)
    const total = rows.count ?? 0
    return {
      rows: (rows.data as CaseListViewRow[]).map(toListRow),
      total,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      facets: {
        caseTypes: [...new Set((facets.data ?? []).map((r) => r.case_type).filter((x): x is string => Boolean(x)))].sort(),
        statuses: [...new Set((facets.data ?? []).map((r) => r.status).filter((x): x is CaseStatus => Boolean(x)))].sort(),
      },
    }
  } catch (e) { return err(e) }
}

type VehicleInput = { year?: unknown; make?: unknown; model?: unknown; vin?: unknown; mileage?: unknown; warrantyStatus?: unknown; purchasePrice?: unknown }

type VehicleFields = Omit<TablesUpdate<'vehicles'>, 'id' | 'case_id' | 'organization_id'>

function vehicleFields(v: VehicleInput): Result<VehicleFields> {
  const fields: VehicleFields = {}
  if (v.year !== undefined) {
    const year = optNum(v.year)
    if (year !== null && (year < 1900 || year > 2100)) return { error: 'Vehicle year must be between 1900 and 2100' }
    fields.year = year
  }
  if (v.make !== undefined) fields.make = optStr(v.make)
  if (v.model !== undefined) fields.model = optStr(v.model)
  if (v.vin !== undefined) {
    const vin = optStr(v.vin)?.toUpperCase() ?? null
    if (vin && !VIN.test(vin)) return { error: 'A VIN has 17 letters and digits, without I, O or Q' }
    fields.vin = vin
  }
  if (v.mileage !== undefined) fields.mileage = optNum(v.mileage)
  if (v.warrantyStatus !== undefined) fields.warranty_status = optStr(v.warrantyStatus)
  if (v.purchasePrice !== undefined) fields.purchase_price = optNum(v.purchasePrice)
  return fields
}

export async function createCase(p: Params): Promise<Result<{ ok: true; caseId: string; caseNumber: string }>> {
  try {
    const organizationId = org()
    const clientName = str(p.clientName)
    const caseType = str(p.caseType)
    if (!clientName) return { error: 'Client name is required' }
    if (!caseType) return { error: 'Case type is required' }
    const status = (CASE_STATUSES.includes(p.status as CaseStatus) ? p.status : 'intake') as CaseStatus
    const priority = (PRIORITIES.includes(p.priority as CasePriority) ? p.priority : 'medium') as CasePriority
    const vehicle = p.vehicle ? vehicleFields(p.vehicle as VehicleInput) : null
    if (vehicle && 'error' in vehicle) return vehicle as { error: string }

    // Reuse a client record the caller can already see, otherwise create one.
    const { data: existing } = await sb().from('clients').select('id, display_name')
      .eq('organization_id', organizationId).ilike('display_name', like(clientName)).limit(1)
    let clientId = existing?.[0]?.id ?? null
    if (!clientId) {
      const { data: created, error } = await sb().from('clients')
        .insert({ organization_id: organizationId, display_name: clientName, email: optStr(p.clientEmail), phone: optStr(p.clientPhone) })
        .select('id').single()
      if (error) return err(error)
      clientId = created.id
    }

    const { data: row, error } = await sb().from('cases').insert({
      organization_id: organizationId,
      case_number: '', // assigned by the database
      case_type: caseType,
      status,
      priority,
      client_id: clientId,
      client_name: clientName,
      lead_attorney_id: optStr(p.attorneyId),
      jurisdiction: optStr(p.jurisdiction) ?? 'California',
      description: optStr(p.description),
    }).select('id, case_number').single()
    if (error) return err(error)

    if (vehicle && Object.values(vehicle).some((v) => v !== null && v !== undefined)) {
      const { error: vErr } = await sb().from('vehicles').insert({ ...(vehicle as VehicleFields), organization_id: organizationId, case_id: row.id } as TablesInsert<'vehicles'>)
      if (vErr) return { error: `Case ${row.case_number} was created, but the vehicle was not saved: ${friendlyError(vErr)}` }
    }
    return { ok: true, caseId: row.id, caseNumber: row.case_number }
  } catch (e) { return err(e) }
}

export async function updateCase(p: Params): Promise<Result<{ ok: true; caseId: string; caseNumber: string }>> {
  try {
    const caseId = str(p.caseId)
    if (!caseId) return { error: 'caseId is required' }
    if (p.status && !CASE_STATUSES.includes(p.status as CaseStatus)) return { error: 'Invalid status' }
    if (p.priority && !PRIORITIES.includes(p.priority as CasePriority)) return { error: 'Invalid priority' }
    const changes: TablesUpdate<'cases'> = {}
    if (p.caseType !== undefined) changes.case_type = str(p.caseType)
    if (p.status !== undefined) changes.status = p.status as CaseStatus
    if (p.priority !== undefined) changes.priority = p.priority as CasePriority
    if (p.attorneyId !== undefined) changes.lead_attorney_id = optStr(p.attorneyId)
    if (p.jurisdiction !== undefined) changes.jurisdiction = optStr(p.jurisdiction)
    if (p.description !== undefined) changes.description = optStr(p.description)

    let caseNumber = ''
    if (Object.keys(changes).length) {
      const { data, error } = await sb().from('cases').update(changes).eq('id', caseId).select('id, case_number')
      if (error) return err(error)
      if (!data?.length) return { error: 'The case was not updated. You may not have edit access to it.' }
      caseNumber = data[0]!.case_number
    }
    if (p.vehicle) {
      const fields = vehicleFields(p.vehicle as VehicleInput)
      if ('error' in fields) return fields as { error: string }
      const { data: v } = await sb().from('vehicles').select('id, organization_id').eq('case_id', caseId).limit(1)
      const res = v?.[0]
        ? await sb().from('vehicles').update(fields).eq('id', v[0].id).select('id')
        : await sb().from('vehicles').insert({ ...fields, organization_id: org(), case_id: caseId } as TablesInsert<'vehicles'>).select('id')
      if (res.error) return err(res.error)
    }
    return { ok: true, caseId, caseNumber }
  } catch (e) { return err(e) }
}

export async function deleteCase(p: Params): Promise<Result<{ ok: true; deletedCaseNumber: string }>> {
  try {
    const { data, error } = await sb().from('cases').delete().eq('id', str(p.caseId)).select('case_number')
    if (error) return err(error)
    if (!data?.length) return { error: 'Only organization owners and admins can delete cases' }
    return { ok: true, deletedCaseNumber: data[0]!.case_number }
  } catch (e) { return err(e) }
}

// ---------------------------------------------------------------------------
// Case detail
// ---------------------------------------------------------------------------
export function describeMatterActivity(action: string, details: Record<string, unknown>): string {
  const d = details ?? {}
  const s = (k: string) => (d[k] == null ? '' : String(d[k]))
  switch (action) {
    case 'case.created': return `Opened ${s('case_number')} (${s('case_type')})`
    case 'case.updated': return d.to_status ? `Status ${s('from_status').replace(/_/g, ' ')} → ${s('to_status').replace(/_/g, ' ')}` : `Updated ${(d.fields as string[] | undefined)?.join(', ').replace(/_/g, ' ') ?? 'the case'}`
    case 'task.created': return `Task added: ${s('title')}`
    case 'task.updated': return s('from_status') && s('from_status') !== s('status') ? `Task "${s('title')}" ${s('from_status').replace(/_/g, ' ')} → ${s('status').replace(/_/g, ' ')}` : `Task updated: ${s('title')}`
    case 'task.deleted': return `Task removed: ${s('title')}`
    case 'event.created': return `Timeline event: ${s('title')}`
    case 'event.updated': return `Timeline event edited: ${s('title')}`
    case 'event.deleted': return `Timeline event removed: ${s('title')}`
    case 'vehicle.created': return `Vehicle added${s('vehicle') ? `: ${s('vehicle')}` : ''}`
    case 'vehicle.updated': return 'Vehicle details updated'
    case 'vehicle.deleted': return 'Vehicle removed'
    case 'case_member.added': return `Matter access granted (${s('role')})`
    case 'case_member.removed': return 'Matter access removed'
    case 'case_member.role_changed': return `Matter access changed to ${s('to')}`
    case 'approval.requested': return `Approval requested (${s('kind').replace(/_/g, ' ')})`
    case 'approval.approved': return 'Approved'
    case 'approval.rejected': return s('note').startsWith(CHANGES_REQUESTED) ? s('note') : `Rejected${s('note') ? `: ${s('note')}` : ''}`
    case 'approval.cancelled': case 'approval.withdrawn': return 'Approval request withdrawn'
    default: return action.replace(/[._]/g, ' ')
  }
}

export async function getCaseDetail(p: Params): Promise<Result<CaseDetail>> {
  try {
    const caseId = str(p.caseId)
    if (!caseId) return { error: 'caseId is required' }
    const { data: c, error } = await sb().from('cases')
      .select('*, client:clients(display_name, email, phone, address, preferred_contact, notes)')
      .eq('id', caseId).maybeSingle()
    if (error) return err(error)
    if (!c) return { error: 'Case not found, or you do not have access to it' }
    const client = (c as unknown as { client: { display_name: string; email: string | null; phone: string | null; address: string | null; preferred_contact: string; notes: string | null } | null }).client

    const [vehicle, documents, events, tasks, comms, activity, caseMembers, orgMembers] = await Promise.all([
      sb().from('vehicles').select('*').eq('case_id', caseId).order('created_at').limit(1),
      sb().from('documents').select(DOCUMENT_COLUMNS).eq('case_id', caseId).eq('kind', 'upload').order('created_at', { ascending: false }),
      sb().from('case_events').select('id, event_date, event_type, title, description, source').eq('case_id', caseId).order('event_date'),
      sb().from('tasks').select('id, title, description, assignee_id, status, priority, due_date, created_by, created_at').eq('case_id', caseId).order('due_date', { nullsFirst: false }),
      sb().from('communications').select('id, case_id, direction, channel, subject, body, status, created_by, ai_generated, created_at, send_via, to_address').eq('case_id', caseId).order('created_at', { ascending: false }),
      sb().from('activity_logs').select('id, actor_id, action, details, created_at').eq('case_id', caseId).order('created_at', { ascending: false }).limit(50),
      sb().from('case_members').select('user_id').eq('case_id', caseId),
      sb().from('organization_members').select('user_id, role').eq('organization_id', c.organization_id).eq('status', 'active'),
    ])

    // People who can be assigned tasks here: the matter team plus admins.
    const assigneeIds = new Set<string>([
      ...(caseMembers.data ?? []).map((m) => m.user_id),
      ...(orgMembers.data ?? []).filter((m) => m.role === 'owner' || m.role === 'admin').map((m) => m.user_id),
      ...(c.lead_attorney_id ? [c.lead_attorney_id] : []),
    ])
    const names = await namesFor([
      c.lead_attorney_id, ...assigneeIds,
      ...(tasks.data ?? []).flatMap((t) => [t.assignee_id, t.created_by]),
      ...(comms.data ?? []).map((m) => m.created_by),
      ...(activity.data ?? []).map((a) => a.actor_id),
    ])
    const v = vehicle.data?.[0]
    const [latestAnalysis, drafts] = await Promise.all([
      latestAnalysisFor(caseId).catch(() => null),
      draftsFor(caseId).catch(() => []),
    ])

    return {
      case: {
        id: c.id, case_number: c.case_number, case_type: c.case_type, status: c.status, priority: c.priority,
        jurisdiction: c.jurisdiction ?? '', description: c.description, intake_date: c.intake_date ?? '',
        client_id: c.client_id ?? '', attorney_id: c.lead_attorney_id ?? '',
        client_name: client?.display_name ?? c.client_name ?? '—', client_email: client?.email ?? null,
        client_phone: client?.phone ?? null, client_address: client?.address ?? null,
        preferred_contact: client?.preferred_contact ?? null, client_notes: client?.notes ?? null,
        attorney_name: c.lead_attorney_id ? names.get(c.lead_attorney_id) ?? null : null,
      },
      vehicle: v ? {
        year: v.year ?? 0, make: v.make ?? '', model: v.model ?? '', vin: v.vin ?? '', mileage: v.mileage ?? 0,
        purchase_date: v.purchase_date ?? '', purchase_price: v.purchase_price == null ? '' : String(v.purchase_price),
        warranty_status: v.warranty_status ?? '—',
      } : null,
      documents: (documents.data ?? []).map((d): DocumentRow => toDocumentRow(d)),
      entities: entitiesFrom(documents.data ?? []),
      events: (events.data ?? []).map((e) => ({ ...e, source: e.source })),
      tasks: (tasks.data ?? []).map((t) => ({
        id: t.id, title: t.title, description: t.description, assigned_to: t.assignee_id ? names.get(t.assignee_id) ?? 'Team member' : null,
        status: t.status, priority: t.priority, due_date: t.due_date ?? '', created_by: t.created_by ? names.get(t.created_by) ?? 'Team member' : 'System',
        created_at: t.created_at,
      })),
      communications: (comms.data ?? []).map((m): CommunicationRow => ({
        ...m, created_by: m.created_by ? names.get(m.created_by) ?? 'Team member' : null,
      })),
      activity: (activity.data ?? []).map((a) => ({
        id: a.id, actor: a.actor_id ? names.get(a.actor_id) ?? 'Team member' : 'System', action: a.action,
        details: describeMatterActivity(a.action, a.details as Record<string, unknown>), created_at: a.created_at,
      })),
      latestAnalysis,
      drafts,
      assignees: [...assigneeIds].map((id) => ({ id, name: names.get(id) ?? 'Team member' })).sort((a, b) => a.name.localeCompare(b.name)),
    }
  } catch (e) { return err(e) }
}

// ---------------------------------------------------------------------------
// Tasks and timeline
// ---------------------------------------------------------------------------
export async function createTask(p: Params): Promise<Result<{ ok: true; taskId: string }>> {
  try {
    const title = str(p.title)
    if (!title) return { error: 'Task title is required' }
    const { data, error } = await sb().from('tasks').insert({
      organization_id: org(),
      case_id: optStr(p.caseId),
      title,
      description: optStr(p.description),
      assignee_id: optStr(p.assignedTo),
      priority: (PRIORITIES.includes(p.priority as CasePriority) ? p.priority : 'medium') as CasePriority,
      due_date: optStr(p.dueDate),
    }).select('id').single()
    return error ? err(error) : { ok: true, taskId: data.id }
  } catch (e) { return err(e) }
}

export async function updateTask(p: Params): Promise<Result<{ ok: true; taskId: string }>> {
  try {
    const taskId = str(p.taskId)
    if (p.status && !TASK_STATUSES.includes(p.status as TaskStatus)) return { error: 'Invalid task status' }
    const changes: TablesUpdate<'tasks'> = {}
    if (p.status !== undefined) changes.status = p.status as TaskStatus
    if (p.priority !== undefined) changes.priority = p.priority as CasePriority
    if (p.assignedTo !== undefined) changes.assignee_id = optStr(p.assignedTo)
    if (p.dueDate !== undefined) changes.due_date = optStr(p.dueDate)
    const { data, error } = await sb().from('tasks').update(changes).eq('id', taskId).select('id')
    if (error) return err(error)
    return data?.length ? { ok: true, taskId } : { error: 'The task was not updated. You may not have access to it.' }
  } catch (e) { return err(e) }
}

export async function createCaseEvent(p: Params): Promise<Result<{ ok: true; eventId: string }>> {
  try {
    const title = str(p.title)
    const eventDate = str(p.eventDate)
    if (!title) return { error: 'Event title is required' }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return { error: 'Event date must be in YYYY-MM-DD format' }
    const { data, error } = await sb().from('case_events').insert({
      organization_id: org(), case_id: str(p.caseId), event_date: eventDate,
      event_type: str(p.eventType) || 'other', title, description: optStr(p.description),
    }).select('id').single()
    return error ? err(error) : { ok: true, eventId: data.id }
  } catch (e) { return err(e) }
}

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------
const RISK_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 }

function payloadText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const p = payload as Record<string, unknown>
  for (const k of ['body', 'content', 'text']) if (typeof p[k] === 'string') return p[k] as string
  // Salesforce updates (Phase 8): show each field as before → after.
  if (p.changes && typeof p.changes === 'object' && typeof p.object === 'string') {
    const labels = (p.field_labels ?? {}) as Record<string, string>
    const show = (v: unknown) => (v === null || v === undefined || v === '' ? '(empty)' : String(v))
    const lines = Object.entries(p.changes as Record<string, { from: unknown; to: unknown }>)
      .map(([f, c]) => `${labels[f] ?? f}\n  now:   ${show(c.from)}\n  after: ${show(c.to)}`)
    return [`Salesforce ${String(p.object_label ?? p.object)}: ${String(p.record_label ?? p.record_id ?? '')}`, `Record id: ${String(p.record_id ?? '')}`, '', ...lines,
      '', 'On approval the update is written to Salesforce, unless one of these fields has changed there in the meantime.'].join('\n')
  }
  return Object.keys(p).length ? JSON.stringify(p, null, 2) : null
}

export async function listApprovals(p: Params): Promise<Result<{ rows: ApprovalRow[] }>> {
  try {
    const status = String(p.status ?? 'pending')
    let q = sb().from('approvals')
      .select('id, case_id, kind, title, summary, payload, risk_level, status, requested_by, requested_via, decided_by, decided_at, decision_note, created_at')
      .eq('organization_id', org())
    if (status === 'changes_requested') q = q.eq('status', 'rejected').ilike('decision_note', `${CHANGES_REQUESTED}%`)
    else if (status === 'rejected') q = q.eq('status', 'rejected').or(`decision_note.is.null,decision_note.not.ilike."${CHANGES_REQUESTED}*"`)
    else if (status !== 'all') q = q.eq('status', status as 'pending')
    const { data, error } = await q.order('created_at', { ascending: false }).limit(100)
    if (error) return err(error)

    const caseIds = [...new Set((data ?? []).map((a) => a.case_id).filter((x): x is string => Boolean(x)))]
    const [cases, names] = await Promise.all([
      caseIds.length ? sb().from('case_list').select('id, case_number, client_name').in('id', caseIds) : Promise.resolve({ data: [] as Array<{ id: string; case_number: string; client_name: string | null }> }),
      namesFor((data ?? []).flatMap((a) => [a.requested_by, a.decided_by])),
    ])
    const caseById = new Map((cases.data ?? []).map((c) => [c.id, c]))

    const rows = (data ?? []).map((a): ApprovalRow => {
      const changesRequested = a.status === 'rejected' && (a.decision_note ?? '').startsWith(CHANGES_REQUESTED)
      const kase = a.case_id ? caseById.get(a.case_id) : undefined
      return {
        id: a.id, item_name: a.title, item_type: a.kind, case_id: a.case_id ?? '',
        created_by: a.requested_by ? names.get(a.requested_by) ?? 'Team member' : null,
        agent_name: a.requested_via === 'user' ? null : a.requested_via === 'agent' ? 'AI agent' : a.requested_via === 'workflow' ? 'Workflow' : 'Integration',
        priority: a.risk_level, status: changesRequested ? 'changes_requested' : a.status,
        preview: a.summary, content: payloadText(a.payload), created_at: a.created_at,
        resolved_at: a.decided_at, resolved_by: a.decided_by ? names.get(a.decided_by) ?? 'Team member' : null,
        resolution_note: a.decision_note, case_number: kase?.case_number ?? '—', client_name: kase?.client_name ?? '—',
      }
    })
    rows.sort((x, y) => (x.status === 'pending' && y.status === 'pending' ? (RISK_ORDER[x.priority] ?? 3) - (RISK_ORDER[y.priority] ?? 3) : 0))
    return { rows }
  } catch (e) { return err(e) }
}

export async function resolveApproval(p: Params): Promise<Result<{ ok: true; decision: string; resolvedBy: string; simulatedSending: boolean }>> {
  try {
    const decision = String(p.decision)
    if (!['approved', 'rejected', 'changes_requested'].includes(decision)) return { error: 'decision must be approved, rejected, or changes_requested' }
    const note = optStr(p.note)
    // The schema has approved / rejected; a change request is a rejection
    // whose note says so, which also returns a draft to its author.
    const { data, error } = await sb().from('approvals').update({
      status: decision === 'approved' ? 'approved' : 'rejected',
      decision_note: decision === 'changes_requested' ? `${CHANGES_REQUESTED}${note ? `: ${note}` : ''}` : note,
    }).eq('id', str(p.approvalId)).select('id')
    if (error) return err(error)
    if (!data?.length) return { error: 'This approval could not be updated. You may not have permission to decide it.' }
    return { ok: true, decision, resolvedBy: 'you', simulatedSending: false }
  } catch (e) { return err(e) }
}

// ---------------------------------------------------------------------------
// Team list (Settings, attorney pickers)
// ---------------------------------------------------------------------------
export async function listUsers(): Promise<Result<{ rows: UserRow[] }>> {
  try {
    const { data, error } = await sb().from('organization_members')
      .select('user_id, role, status, created_at, profile:profiles!organization_members_user_id_fkey(full_name, email, title)')
      .eq('organization_id', org()).neq('status', 'invited').order('created_at')
    if (error) return err(error)
    return {
      rows: (data ?? []).map((m) => {
        const prof = m.profile as unknown as { full_name: string | null; email: string | null; title: string | null } | null
        return {
          id: m.user_id, name: prof?.full_name || prof?.email || 'Team member', email: prof?.email ?? '',
          role: m.role, title: prof?.title ?? null, active: m.status === 'active', created_at: m.created_at,
        }
      }),
    }
  } catch (e) { return err(e) }
}

// ---------------------------------------------------------------------------
// Overview and analytics
// ---------------------------------------------------------------------------
export async function getOverview(): Promise<Result<OverviewData>> {
  try {
    const organizationId = org()
    const monthStart = new Date(); monthStart.setDate(1)
    const ms = monthStart.toISOString().slice(0, 10)
    const count = { count: 'exact' as const, head: true }

    const [allCases, docs, pending, tasksDone, tasksTotal, recent, runs, openTasks, usage, aiComms] = await Promise.all([
      sb().from('case_list').select('status, intake_date').eq('organization_id', organizationId).limit(5000),
      sb().from('documents').select('id', count).eq('organization_id', organizationId).or('status.eq.ready,ingest_status.eq.embedded'),
      sb().from('approvals').select('id', count).eq('organization_id', organizationId).eq('status', 'pending'),
      sb().from('tasks').select('id', count).eq('organization_id', organizationId).eq('status', 'done'),
      sb().from('tasks').select('id', count).eq('organization_id', organizationId),
      sb().from('case_list').select('id, case_number, case_type, status, priority, updated_at, client_name, attorney_name').eq('organization_id', organizationId).order('updated_at', { ascending: false }).limit(8),
      sb().from('ai_runs').select('id, purpose, status, model, case_id, created_at').eq('organization_id', organizationId).order('created_at', { ascending: false }).limit(500),
      sb().from('tasks').select('id, title, priority, status, due_date, case_id').eq('organization_id', organizationId).in('status', ['open', 'in_progress', 'blocked']).order('due_date', { nullsFirst: false }).limit(8),
      sb().from('ai_usage').select('model, input_tokens, output_tokens, cost_usd').eq('organization_id', organizationId).gte('usage_date', daysAgo(7)),
      sb().from('communications').select('id', count).eq('organization_id', organizationId).eq('ai_generated', true),
    ])
    const firstError = [allCases, recent].find((r) => r.error)?.error
    if (firstError) return err(firstError)

    const caseIds = [...new Set([...(runs.data ?? []).map((r) => r.case_id), ...(openTasks.data ?? []).map((t) => t.case_id)].filter((x): x is string => Boolean(x)))]
    const { data: caseRefs } = caseIds.length
      ? await sb().from('case_list').select('id, case_number, client_name').in('id', caseIds)
      : { data: [] as Array<{ id: string; case_number: string; client_name: string | null }> }
    const caseRef = new Map((caseRefs ?? []).map((c) => [c.id, c]))

    const perf = new Map<string, { total_runs: number; completed: number; pending: number }>()
    for (const r of runs.data ?? []) {
      const p = perf.get(r.purpose) ?? { total_runs: 0, completed: 0, pending: 0 }
      p.total_runs++
      if (r.status === 'succeeded') p.completed++
      if (r.status === 'running') p.pending++
      perf.set(r.purpose, p)
    }
    const byModel = new Map<string, { tokens: number; cost: number }>()
    for (const u of usage.data ?? []) {
      const m = byModel.get(u.model) ?? { tokens: 0, cost: 0 }
      m.tokens += u.input_tokens + u.output_tokens
      m.cost += Number(u.cost_usd)
      byModel.set(u.model, m)
    }
    const cases = allCases.data ?? []

    return {
      kpis: {
        activeCases: cases.filter((c) => !CLOSED.includes(c.status as CaseStatus)).length,
        totalCases: cases.length,
        newCasesThisMonth: cases.filter((c) => (c.intake_date ?? '') >= ms).length,
        documentsProcessed: docs.count ?? 0,
        pendingApprovals: pending.count ?? 0,
        aiTasksCompleted: tasksDone.count ?? 0,
        tasksTotal: tasksTotal.count ?? 0,
      },
      caseActivity: (recent.data ?? []).map((c) => ({
        id: c.id ?? '', case_number: c.case_number ?? '', case_type: c.case_type ?? '', status: c.status ?? 'intake', priority: c.priority ?? 'medium',
        last_updated: c.updated_at ?? '', client: c.client_name ?? '—', attorney: c.attorney_name ?? '',
      })),
      aiFeed: (runs.data ?? []).slice(0, 8).map((r) => ({
        id: r.id, run_type: r.purpose, agent_name: r.purpose.replace(/_/g, ' ').replace(/^\w/, (x) => x.toUpperCase()),
        status: r.status === 'succeeded' ? 'completed' : r.status, output_summary: `${r.model}`, created_at: r.created_at,
        case_number: r.case_id ? caseRef.get(r.case_id)?.case_number ?? null : null,
      })),
      deadlines: (openTasks.data ?? []).map((t) => ({
        id: t.id, title: t.title, priority: t.priority, status: t.status, due_date: t.due_date ?? '',
        case_number: t.case_id ? caseRef.get(t.case_id)?.case_number ?? '—' : '—',
        client: t.case_id ? caseRef.get(t.case_id)?.client_name ?? '—' : '—',
      })),
      agentPerformance: [...perf.entries()].map(([purpose, p]) => ({ agent_name: purpose.replace(/_/g, ' ').replace(/^\w/, (x) => x.toUpperCase()), ...p })),
      usageByAgent: [...byModel.entries()].map(([model, m]) => ({ agent_name: model, tokens: m.tokens, cost: m.cost.toFixed(4) })),
      aiCommunications: aiComms.count ?? 0,
    }
  } catch (e) { return err(e) }
}

export async function getAnalytics(p: Params): Promise<Result<AnalyticsData>> {
  try {
    const organizationId = org()
    const days = Math.min(365, Math.max(7, Number(p.days ?? 30)))
    const since = daysAgo(days)
    const caseType = p.caseType && p.caseType !== 'all' ? String(p.caseType) : null

    let casesQ = sb().from('case_list').select('id, status').eq('organization_id', organizationId).gte('intake_date', since)
    if (caseType) casesQ = casesQ.eq('case_type', caseType)
    const [cases, usage, runs, executions, approvals] = await Promise.all([
      casesQ.limit(5000),
      sb().from('ai_usage').select('usage_date, input_tokens, output_tokens, cost_usd').eq('organization_id', organizationId).gte('usage_date', since).order('usage_date'),
      sb().from('ai_runs').select('purpose, model, status, input_tokens, output_tokens, cost_usd, case_id').eq('organization_id', organizationId).gte('created_at', since).limit(5000),
      sb().from('workflow_executions').select('status').eq('organization_id', organizationId).gte('created_at', since).limit(5000),
      sb().from('approvals').select('status').eq('organization_id', organizationId).gte('created_at', since).limit(5000),
    ])
    if (cases.error) return err(cases.error)

    const caseIds = new Set((cases.data ?? []).map((c) => c.id))
    const runRows = (runs.data ?? []).filter((r) => !caseType || (r.case_id && caseIds.has(r.case_id)))

    const byDay = new Map<string, { tokens: number; cost: number }>()
    for (const u of usage.data ?? []) {
      const d = byDay.get(u.usage_date) ?? { tokens: 0, cost: 0 }
      d.tokens += u.input_tokens + u.output_tokens
      d.cost += Number(u.cost_usd)
      byDay.set(u.usage_date, d)
    }
    const group = <K extends string>(key: (r: (typeof runRows)[number]) => K) => {
      const m = new Map<K, { runs: number; tokens: number; cost: number }>()
      for (const r of runRows) {
        const g = m.get(key(r)) ?? { runs: 0, tokens: 0, cost: 0 }
        g.runs++; g.tokens += r.input_tokens + r.output_tokens; g.cost += Number(r.cost_usd)
        m.set(key(r), g)
      }
      return m
    }
    const byPurpose = group((r) => r.purpose)
    const byModel = group((r) => r.model)
    const ex = executions.data ?? []
    const wf = {
      total: ex.length,
      completed: ex.filter((e) => e.status === 'succeeded').length,
      failed: ex.filter((e) => e.status === 'failed').length,
      awaiting: ex.filter((e) => e.status === 'waiting_approval').length,
    }
    const ap = (approvals.data ?? []).filter((a) => a.status !== 'cancelled' && a.status !== 'expired')
    const decided = ap.filter((a) => a.status === 'approved' || a.status === 'rejected').length
    const totalCost = runRows.reduce((s, r) => s + Number(r.cost_usd), 0)
    const totalCases = cases.data?.length ?? 0

    return {
      demoNotice: 'Figures come from this organization\'s records. Time saved and document processing time are not measured yet, so they are not shown.',
      kpis: {
        totalCases,
        closedWon: (cases.data ?? []).filter((c) => c.status === 'closed_won').length,
        aiTasksCompleted: runRows.filter((r) => r.status === 'succeeded').length,
        humanReviewRate: ap.length ? Math.round((decided / ap.length) * 100) : 0,
        pendingApprovals: ap.filter((a) => a.status === 'pending').length,
        workflowSuccessRate: wf.total ? Math.round((wf.completed / wf.total) * 100) : 0,
        estHoursSaved: null,
        avgDocProcessingHours: null,
        estCostPerCase: totalCases ? Math.round((totalCost / totalCases) * 100) / 100 : 0,
      },
      usageByDay: [...byDay.entries()].map(([usage_date, d]) => ({ usage_date, tokens: d.tokens, cost: d.cost.toFixed(4) })),
      usageByAgent: [...byPurpose.entries()].map(([purpose, g]) => ({ agent_name: purpose.replace(/_/g, ' ').replace(/^\w/, (x) => x.toUpperCase()), runs: g.runs, tokens: g.tokens, cost: g.cost.toFixed(4) })),
      modelSplit: [...byModel.entries()].map(([model, g]) => ({ model, runs: g.runs, tokens: g.tokens, cost: g.cost.toFixed(4) })),
      workflowStats: wf,
    }
  } catch (e) { return err(e) }
}
