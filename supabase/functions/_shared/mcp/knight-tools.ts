// The tools the LawFirm OS MCP server exposes to external MCP clients.
//
// Code holds what must not drift: each tool's input validation and what it
// may read or write. The database row (public.mcp_tools, server_id null) holds
// what an administrator tunes per organization: enabled, permission, allowed
// roles, risk level and rate limit. The rows are installed from this file by
// the Phase 7 migration (mcp.test.ts fails if they differ).
//
// Every handler runs inside a transaction as the calling user, so RLS and the
// database guards decide what is visible and what may change. No tool runs
// SQL supplied by the caller, sends anything outside the workspace, or
// deletes anything. Drafted emails and documents wait for attorney approval.
import { z } from 'zod'

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'must be a UUID')
const text = (max: number) => z.string().trim().min(1).max(max)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date as YYYY-MM-DD')
const limit = (max: number, dflt: number) => z.number().int().min(1).max(max).default(dflt)

const CASE_STATUSES = ['intake', 'active', 'under_review', 'demand_sent', 'settlement_discussions', 'litigation', 'closed_won', 'closed_lost'] as const
const TASK_STATUSES = ['open', 'in_progress', 'blocked', 'done', 'cancelled'] as const
const PRIORITIES = ['low', 'medium', 'high'] as const

export type RiskLevel = 'low' | 'medium' | 'high'

export type KnightToolDefinition = {
  name: string
  title: string
  description: string
  input: z.ZodObject
  /** Permission needed besides mcp.use; null = mcp.use alone */
  requiredPermission: string | null
  risk: RiskLevel
  /** Installed enabled? Tools that write start disabled until an administrator turns them on. */
  enabledByDefault: boolean
  rateLimitPerMinute: number
  requiresApproval: boolean
  readOnly: boolean
}

export const KNIGHT_TOOLS: Record<string, KnightToolDefinition> = {
  search_cases: {
    name: 'search_cases',
    title: 'Search cases',
    description: 'Find matters you can access by case number, title, client name or vehicle. Returns up to 25 matters with status, priority and lead attorney.',
    input: z.strictObject({
      query: z.string().trim().max(200).optional().describe('Words to look for; omit to list the most recently updated matters'),
      status: z.enum(CASE_STATUSES).optional(),
      limit: limit(25, 10),
    }),
    requiredPermission: null, risk: 'low', enabledByDefault: true, rateLimitPerMinute: 60, requiresApproval: false, readOnly: true,
  },
  get_case_details: {
    name: 'get_case_details',
    title: 'Get case details',
    description: "One matter's summary: client, vehicle, status, description, open tasks and the list of documents (metadata only).",
    input: z.strictObject({ case_id: uuid }),
    requiredPermission: null, risk: 'low', enabledByDefault: true, rateLimitPerMinute: 60, requiresApproval: false, readOnly: true,
  },
  search_documents: {
    name: 'search_documents',
    title: 'Search documents',
    description: "Semantic search over the text of processed documents you can access, optionally within one matter. Returns excerpts with document id, title and pages.",
    input: z.strictObject({
      query: text(1000),
      case_id: uuid.optional(),
      match_count: limit(10, 6),
    }),
    requiredPermission: null, risk: 'low', enabledByDefault: true, rateLimitPerMinute: 30, requiresApproval: false, readOnly: true,
  },
  get_document_metadata: {
    name: 'get_document_metadata',
    title: 'Get document metadata',
    description: "A document's details without its contents: title, matter, category, type, processing and review status, pages, size and dates.",
    input: z.strictObject({ document_id: uuid }),
    requiredPermission: null, risk: 'low', enabledByDefault: true, rateLimitPerMinute: 60, requiresApproval: false, readOnly: true,
  },
  get_case_timeline: {
    name: 'get_case_timeline',
    title: 'Get case timeline',
    description: "A matter's timeline events in date order: purchase, defects, repair attempts, correspondence, filings.",
    input: z.strictObject({ case_id: uuid }),
    requiredPermission: null, risk: 'low', enabledByDefault: true, rateLimitPerMinute: 60, requiresApproval: false, readOnly: true,
  },
  get_pending_approvals: {
    name: 'get_pending_approvals',
    title: 'Get pending approvals',
    description: 'Approval requests still waiting for a decision that you can see, optionally for one matter. Decisions are made in LawFirm OS, not through this tool.',
    input: z.strictObject({ case_id: uuid.optional(), limit: limit(50, 20) }),
    requiredPermission: null, risk: 'low', enabledByDefault: true, rateLimitPerMinute: 60, requiresApproval: false, readOnly: true,
  },
  create_task: {
    name: 'create_task',
    title: 'Create task',
    description: 'Create a follow-up task, on a matter or for the firm. Needs permission to manage tasks.',
    input: z.strictObject({
      case_id: uuid.optional(),
      title: text(300),
      description: z.string().trim().max(4000).optional(),
      priority: z.enum(PRIORITIES).default('medium'),
      due_date: day.optional(),
      assignee_id: uuid.optional(),
    }),
    requiredPermission: 'tasks.manage', risk: 'medium', enabledByDefault: false, rateLimitPerMinute: 10, requiresApproval: false, readOnly: false,
  },
  update_task: {
    name: 'update_task',
    title: 'Update task',
    description: "Change a task's status, title, description, priority or due date. Assignees may change status; other fields need permission to manage the task.",
    input: z.strictObject({
      task_id: uuid,
      status: z.enum(TASK_STATUSES).optional(),
      title: text(300).optional(),
      description: z.string().trim().max(4000).optional(),
      priority: z.enum(PRIORITIES).optional(),
      due_date: day.nullable().optional(),
    }),
    requiredPermission: null, risk: 'medium', enabledByDefault: false, rateLimitPerMinute: 20, requiresApproval: false, readOnly: false,
  },
  draft_client_email: {
    name: 'draft_client_email',
    title: 'Draft client email',
    description: "Save an email to the matter's client as a draft waiting for attorney approval. It is addressed to the client email on file and is never sent by this tool.",
    input: z.strictObject({
      case_id: uuid,
      subject: text(300),
      body: text(20000),
    }),
    requiredPermission: 'communications.draft', risk: 'high', enabledByDefault: false, rateLimitPerMinute: 5, requiresApproval: true, readOnly: false,
  },
  create_document_draft: {
    name: 'create_document_draft',
    title: 'Create document draft',
    description: 'Save a document draft (Markdown) on a matter. It stays an editable draft unless submit_for_approval is true, which sends it to the Approval Center. Nothing is filed.',
    input: z.strictObject({
      case_id: uuid,
      title: text(300),
      content: text(100000),
      document_type: text(100).optional(),
      submit_for_approval: z.boolean().default(false),
    }),
    requiredPermission: 'documents.upload', risk: 'medium', enabledByDefault: false, rateLimitPerMinute: 5, requiresApproval: false, readOnly: false,
  },
}

export const KNIGHT_TOOL_NAMES = Object.keys(KNIGHT_TOOLS)

/** JSON Schema for a tool's input, as published to MCP clients and stored in mcp_tools. */
export function knightToolInputSchema(input: z.ZodType): Record<string, unknown> {
  const raw = z.toJSONSchema(input, { io: 'input' }) as Record<string, unknown>
  delete raw.$schema
  return raw
}

// ---------------------------------------------------------------------------
// Authorization decision (pure, so it can be tested without a database)
// ---------------------------------------------------------------------------
export type ToolRow = {
  id: string
  name: string
  enabled: boolean
  required_permission: string | null
  allowed_roles: string[] | null
  rate_limit_per_minute: number
}

export type CallFacts = {
  tool: ToolRow | null
  memberRole: string | null
  hasMcpUse: boolean
  hasRequiredPermission: boolean
  /** null = a LawFirm OS session, not an OAuth client */
  oauthClientId: string | null
  clientApproved: boolean
  callsLastMinute: number
}

export type Decision =
  | { allow: true }
  | { allow: false; status: 'denied' | 'rate_limited'; message: string }

export function decideCall(f: CallFacts): Decision {
  if (!f.memberRole) return { allow: false, status: 'denied', message: 'You are not an active member of this organization.' }
  if (f.oauthClientId && !f.clientApproved) {
    return { allow: false, status: 'denied', message: 'This MCP client has not been approved by your administrator.' }
  }
  if (!f.hasMcpUse) return { allow: false, status: 'denied', message: 'Your role does not allow MCP access.' }
  if (!f.tool || !f.tool.enabled) return { allow: false, status: 'denied', message: 'This tool is turned off for your organization.' }
  if (f.tool.allowed_roles && f.tool.allowed_roles.length && !f.tool.allowed_roles.includes(f.memberRole)) {
    return { allow: false, status: 'denied', message: 'Your role may not use this tool.' }
  }
  if (f.tool.required_permission && !f.hasRequiredPermission) {
    return { allow: false, status: 'denied', message: 'You do not have the permission this tool needs.' }
  }
  if (f.callsLastMinute >= f.tool.rate_limit_per_minute) {
    return { allow: false, status: 'rate_limited', message: `Rate limit reached (${f.tool.rate_limit_per_minute} calls a minute). Try again shortly.` }
  }
  return { allow: true }
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------
/** Data access as the calling user (RLS applies). Implemented in pg.ts. */
export interface KnightData {
  searchCases(p: { query?: string; status?: string; limit: number }): Promise<unknown[]>
  caseDetails(caseId: string): Promise<Record<string, unknown> | null>
  caseTimeline(caseId: string): Promise<unknown[] | null>
  searchChunks(embedding: string, caseId: string | null, count: number): Promise<Array<Record<string, unknown>>>
  documentMetadata(documentId: string): Promise<Record<string, unknown> | null>
  pendingApprovals(caseId: string | null, limit: number): Promise<unknown[]>
  createTask(p: Record<string, unknown>): Promise<Record<string, unknown>>
  updateTask(taskId: string, patch: Record<string, unknown>): Promise<Record<string, unknown> | null>
  draftEmail(p: { case_id: string; subject: string; body: string }): Promise<Record<string, unknown> | null>
  createDocumentDraft(p: { case_id: string; title: string; content: string; document_type?: string; submit_for_approval: boolean }): Promise<Record<string, unknown>>
}

export type ToolResult = { data: unknown; caseId?: string | null } | { error: string; caseId?: string | null }

export class ToolInputError extends Error {}

export function parseToolInput(name: string, raw: unknown): Record<string, unknown> {
  const def = KNIGHT_TOOLS[name]
  if (!def) throw new ToolInputError(`Unknown tool ${name}`)
  const parsed = def.input.safeParse(raw ?? {})
  if (!parsed.success) {
    throw new ToolInputError(parsed.error.issues.slice(0, 5)
      .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; '))
  }
  return parsed.data as Record<string, unknown>
}

/** The matter a call concerns, for the audit log (from validated input only). */
export function caseIdOf(input: Record<string, unknown>): string | null {
  return typeof input.case_id === 'string' ? input.case_id : null
}

export async function runKnightTool(
  name: string,
  input: Record<string, unknown>,
  data: KnightData,
  embed: ((q: string) => Promise<string>) | null,
): Promise<ToolResult> {
  const caseId = caseIdOf(input)
  switch (name) {
    case 'search_cases':
      return { data: await data.searchCases(input as { query?: string; status?: string; limit: number }) }
    case 'get_case_details': {
      const row = await data.caseDetails(caseId!)
      return row ? { data: row, caseId } : { error: 'Matter not found, or you do not have access to it.', caseId: null }
    }
    case 'get_case_timeline': {
      const rows = await data.caseTimeline(caseId!)
      return rows ? { data: rows, caseId } : { error: 'Matter not found, or you do not have access to it.', caseId: null }
    }
    case 'search_documents': {
      if (!embed) return { error: 'Document search is unavailable right now.' }
      const hits = await data.searchChunks(await embed(String(input.query)), caseId, Number(input.match_count))
      return { data: hits.length ? hits : 'No matching document text found.', caseId }
    }
    case 'get_document_metadata': {
      const row = await data.documentMetadata(String(input.document_id))
      return row ? { data: row, caseId: (row.case_id as string | null) ?? null } : { error: 'Document not found, or you do not have access to it.' }
    }
    case 'get_pending_approvals':
      return { data: await data.pendingApprovals(caseId, Number(input.limit)), caseId }
    case 'create_task':
      return { data: await data.createTask(input), caseId }
    case 'update_task': {
      const { task_id, ...patch } = input
      if (Object.keys(patch).length === 0) return { error: 'Nothing to change: give a status, title, description, priority or due date.' }
      const row = await data.updateTask(String(task_id), patch)
      return row ? { data: row, caseId: (row.case_id as string | null) ?? null } : { error: 'Task not found, or you may not change it.' }
    }
    case 'draft_client_email': {
      const row = await data.draftEmail(input as { case_id: string; subject: string; body: string })
      return row
        ? { data: { ...row, note: 'Saved as a draft waiting for attorney approval. Nothing was sent.' }, caseId }
        : { error: 'Matter not found, or you do not have access to it.', caseId: null }
    }
    case 'create_document_draft': {
      const row = await data.createDocumentDraft(input as { case_id: string; title: string; content: string; document_type?: string; submit_for_approval: boolean })
      return {
        data: { ...row, note: input.submit_for_approval ? 'Saved and sent to the Approval Center. Nothing was filed.' : 'Saved as an editable draft. Nothing was filed.' },
        caseId,
      }
    }
    default:
      return { error: `Unknown tool ${name}` }
  }
}

/** Arguments as stored in the audit log: long free text is replaced by its length. */
export function redactArguments(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input)) {
    out[k] = typeof v === 'string' && v.length > 200 ? `[${v.length} characters]` : v
  }
  return out
}
