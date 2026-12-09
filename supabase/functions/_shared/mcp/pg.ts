// Postgres side of the LawFirm OS MCP server.
//
// The mcp Edge Function connects directly to Postgres (SUPABASE_DB_URL), like
// the agent worker. For each tool call it:
//   1. gathers the facts for the authorization decision (membership, role,
//      permissions, tool settings, client approval, recent calls), holding a
//      per-user-and-tool advisory lock so the rate limit cannot be raced;
//   2. runs the tool as the calling user: `set local role authenticated` with
//      the user's id in request.jwt.claims, exactly as PostgREST does, so RLS,
//      guards and audit triggers treat it as the user's own action;
//   3. writes the call to mcp_tool_calls (as the server; users cannot write
//      that table), whatever the outcome.
import type postgres from 'postgres'
import {
  KNIGHT_TOOLS, ToolInputError, decideCall, parseToolInput, redactArguments, runKnightTool,
  type CallFacts, type KnightData, type ToolRow,
} from './knight-tools.ts'

type Sql = postgres.Sql
type Tx = postgres.TransactionSql

export type McpCaller = {
  userId: string
  organizationId: string
  /** client_id claim of an OAuth access token; null for a LawFirm OS session */
  oauthClientId: string | null
  clientName: string
}

export type McpToolResponse = { text: string; isError: boolean }

async function actAsUser(tx: Tx, caller: McpCaller) {
  const claims: Record<string, unknown> = { sub: caller.userId, role: 'authenticated' }
  if (caller.oauthClientId) claims.client_id = caller.oauthClientId
  await tx`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true),
                  set_config('request.jwt.claim.sub', ${caller.userId}, true)`
  await tx.unsafe('set local role authenticated')
}

async function actAsServer(tx: Tx) {
  await tx.unsafe('reset role')
  await tx`select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true)`
}

/** Claims without the role switch: lets private.has_permission() see the caller. */
async function identify(tx: Tx, caller: McpCaller) {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: caller.userId, role: 'authenticated' })}, true),
                  set_config('request.jwt.claim.sub', ${caller.userId}, true)`
}

// ---------------------------------------------------------------------------
// Organization and client
// ---------------------------------------------------------------------------
export type OrgResolution = { organizationId: string } | { error: string }

/** The organization a connection works in: the one asked for, or the user's only one. */
export async function resolveOrganization(sql: Sql, userId: string, requested: string | null): Promise<OrgResolution> {
  const rows = await sql<Array<{ id: string; name: string }>>`
    select o.id, o.name from public.organization_members m
      join public.organizations o on o.id = m.organization_id
      join public.profiles p on p.id = m.user_id
     where m.user_id = ${userId} and m.status = 'active' and o.status = 'active' and p.status = 'active'
     order by o.name`
  if (requested) {
    const hit = rows.find((r) => r.id === requested)
    return hit ? { organizationId: hit.id } : { error: 'You are not an active member of that organization.' }
  }
  if (rows.length === 1) return { organizationId: rows[0].id }
  if (rows.length === 0) return { error: 'You are not an active member of any organization.' }
  return {
    error: `You belong to several organizations. Add ?organization=<id> to the server URL: ${rows.map((r) => `${r.name} (${r.id})`).join(', ')}`,
  }
}

export async function oauthClientName(sql: Sql, clientId: string): Promise<string | null> {
  try {
    const rows = await sql`select client_name from auth.oauth_clients where id::text = ${clientId} and deleted_at is null`
    return (rows[0]?.client_name as string | undefined) ?? null
  } catch {
    return null
  }
}

export async function isClientApproved(sql: Sql, organizationId: string, clientId: string): Promise<boolean> {
  const rows = await sql`select 1 from public.mcp_clients where organization_id = ${organizationId} and client_id = ${clientId} and enabled`
  return rows.length > 0
}

/** Records a connection attempt from a client the organization has not approved, so administrators can review it. */
export async function logUnapprovedClient(sql: Sql, caller: McpCaller) {
  await sql`
    insert into public.mcp_tool_calls (organization_id, tool_name, user_id, source, client_name, oauth_client_id, status, error)
    values (${caller.organizationId}, 'connect', ${caller.userId}, 'external_client', ${caller.clientName.slice(0, 200)},
            ${caller.oauthClientId}, 'denied', 'MCP client not approved for this organization')`
}

// ---------------------------------------------------------------------------
// Tool listing
// ---------------------------------------------------------------------------
type ToolFactsRow = ToolRow & { member_role: string | null; has_mcp_use: boolean; has_required: boolean }

async function toolFacts(tx: Tx, caller: McpCaller, name: string | null): Promise<ToolFactsRow[]> {
  const org = caller.organizationId
  return await tx<ToolFactsRow[]>`
    select t.id, t.name, t.enabled, t.required_permission, t.allowed_roles::text[] as allowed_roles, t.rate_limit_per_minute,
           (select m.role::text from public.organization_members m
             where m.organization_id = ${org} and m.user_id = ${caller.userId} and m.status = 'active') as member_role,
           private.has_permission(${org}, 'mcp.use') as has_mcp_use,
           (t.required_permission is null or private.has_permission(${org}, t.required_permission)) as has_required
      from public.mcp_tools t
     where t.organization_id = ${org} and t.server_id is null
       ${name ? tx`and t.name = ${name}` : tx``}`
}

/** The Knight tools this caller may use right now. */
export async function listAllowedTools(sql: Sql, caller: McpCaller): Promise<string[]> {
  return await sql.begin(async (tx) => {
    await identify(tx, caller)
    const rows = await toolFacts(tx, caller, null)
    return rows
      .filter((r) => KNIGHT_TOOLS[r.name])
      .filter((r) => decideCall({
        tool: r, memberRole: r.member_role, hasMcpUse: r.has_mcp_use, hasRequiredPermission: r.has_required,
        oauthClientId: null, clientApproved: true, callsLastMinute: 0,
      }).allow)
      .map((r) => r.name)
  })
}

// ---------------------------------------------------------------------------
// Tool calls
// ---------------------------------------------------------------------------
function friendlyDbError(err: unknown): string {
  const e = err as { code?: string; message?: string }
  if (e?.code === '42501') {
    const m = e.message ?? ''
    return /row-level security|permission denied for/.test(m)
      ? 'You do not have permission to do this on that record.'
      : m.slice(0, 300)
  }
  if (e?.code === '23503') return 'A referenced record does not exist or is not accessible.'
  if (e?.code === '23514' || e?.code === '22P02' || e?.code === '22007') return 'One of the values is not valid.'
  return 'The tool failed. Try again or contact your administrator.'
}

export async function callKnightTool(
  sql: Sql,
  caller: McpCaller,
  name: string,
  rawArgs: unknown,
  embed: ((q: string) => Promise<string>) | null,
): Promise<McpToolResponse> {
  const started = Date.now()
  return await sql.begin(async (tx) => {
    const org = caller.organizationId
    await tx`select pg_advisory_xact_lock(hashtextextended(${`mcp:${caller.userId}:${name}`}, 0))`
    await identify(tx, caller)
    const facts = (await toolFacts(tx, caller, name))[0] ?? null
    const approved = caller.oauthClientId
      ? (await tx`select 1 from public.mcp_clients where organization_id = ${org} and client_id = ${caller.oauthClientId} and enabled`).length > 0
      : true
    const [{ n }] = facts
      ? await tx`select count(*)::int as n from public.mcp_tool_calls
                  where user_id = ${caller.userId} and tool_id = ${facts.id}
                    and created_at > now() - interval '1 minute' and status <> 'rate_limited'`
      : [{ n: 0 }]
    const callFacts: CallFacts = {
      tool: facts && KNIGHT_TOOLS[facts.name] ? facts : null,
      memberRole: facts?.member_role ?? (await tx`select m.role::text as r from public.organization_members m
                    where m.organization_id = ${org} and m.user_id = ${caller.userId} and m.status = 'active'`)[0]?.r ?? null,
      hasMcpUse: facts?.has_mcp_use ?? false,
      hasRequiredPermission: facts?.has_required ?? false,
      oauthClientId: caller.oauthClientId,
      clientApproved: approved,
      callsLastMinute: Number(n),
    }

    const audit = async (status: 'succeeded' | 'denied' | 'failed' | 'rate_limited', args: Record<string, unknown>, error: string | null, caseId: string | null) => {
      await actAsServer(tx)
      await tx`
        insert into public.mcp_tool_calls (organization_id, tool_id, tool_name, user_id, source, client_name, oauth_client_id,
                                           case_id, arguments, status, error, duration_ms)
        values (${org}, ${facts?.id ?? null}, ${name.slice(0, 100)}, ${caller.userId}, 'external_client', ${caller.clientName.slice(0, 200)},
                ${caller.oauthClientId},
                (select c.id from public.cases c where c.id = ${caseId} and c.organization_id = ${org}),
                ${tx.json(args as never)}, ${status}, ${error ? error.slice(0, 1000) : null}, ${Date.now() - started})`
    }

    const decision = decideCall(callFacts)
    if (!decision.allow) {
      await audit(decision.status, {}, decision.message, null)
      return { text: decision.message, isError: true }
    }

    let input: Record<string, unknown>
    try {
      input = parseToolInput(name, rawArgs)
    } catch (err) {
      const msg = err instanceof ToolInputError ? `Invalid input: ${err.message}` : 'Invalid input'
      await audit('failed', {}, msg, null)
      return { text: msg, isError: true }
    }

    let result: Awaited<ReturnType<typeof runKnightTool>>
    try {
      result = await tx.savepoint(async (sp) => {
        await actAsUser(sp as unknown as Tx, caller)
        const r = await runKnightTool(name, input, pgKnightData(sp as unknown as Tx, org), embed)
        if ('error' in r) throw Object.assign(new Error(r.error), { toolResult: r })
        return r
      })
    } catch (err) {
      const toolResult = (err as { toolResult?: { error: string } }).toolResult
      const msg = toolResult ? toolResult.error : friendlyDbError(err)
      if (!toolResult) console.error('mcp tool failed', name, (err as Error)?.message)
      await audit('failed', redactArguments(input), msg, null)
      return { text: msg, isError: true }
    }
    await audit('succeeded', redactArguments(input), null, result.caseId ?? null)
    const body = typeof result.data === 'string' ? result.data : JSON.stringify(result.data, null, 2)
    return { text: body.length > 60000 ? body.slice(0, 60000) + '\n[truncated]' : body, isError: false }
  })
}

// ---------------------------------------------------------------------------
// Data access as the calling user
// ---------------------------------------------------------------------------
const like = (s: string) => `%${s.replace(/[%_\\]/g, (c) => `\\${c}`)}%`

export function pgKnightData(tx: Tx, org: string): KnightData {
  return {
    async searchCases({ query, status, limit }) {
      const q = query?.trim()
      return [...await tx`
        select id, case_number, title, case_type, status, priority, client_name, attorney_name as lead_attorney, vehicle, updated_at
          from public.case_list
         where organization_id = ${org}
           ${status ? tx`and status = ${status}` : tx``}
           ${q ? tx`and (case_number ilike ${like(q)} or title ilike ${like(q)} or client_name ilike ${like(q)} or vehicle ilike ${like(q)})` : tx``}
         order by updated_at desc limit ${limit}`]
    },
    async caseDetails(caseId) {
      const [c] = await tx`
        select l.id, l.case_number, l.title, l.case_type, l.status, l.priority, l.jurisdiction, l.intake_date,
               l.client_name, l.attorney_name as lead_attorney, l.vehicle, l.vin, c.description, l.updated_at
          from public.case_list l join public.cases c on c.id = l.id
         where l.organization_id = ${org} and l.id = ${caseId}`
      if (!c) return null
      const [tasks, documents] = await Promise.all([
        tx`select id, title, status, priority, due_date from public.tasks
            where case_id = ${caseId} and status not in ('done', 'cancelled') order by due_date nulls last limit 25`,
        tx`select id, title, kind, category, status, ingest_status, review_status, page_count, created_at from public.documents
            where case_id = ${caseId} order by created_at desc limit 50`,
      ])
      return { ...c, open_tasks: [...tasks], documents: [...documents] }
    },
    async caseTimeline(caseId) {
      const [c] = await tx`select 1 from public.cases where id = ${caseId} and organization_id = ${org}`
      if (!c) return null
      return [...await tx`
        select id, event_date, event_type, title, description, source from public.case_events
         where case_id = ${caseId} order by event_date asc limit 300`]
    },
    async searchChunks(embedding, caseId, count) {
      const rows = await tx`
        select m.document_id, m.case_id, m.content, m.page_from, m.page_to, m.similarity
          from public.match_document_chunks(${embedding}::extensions.vector(384), ${count * 4}, ${org}, ${caseId}) m`
      const hits = rows.filter((r) => Number(r.similarity) >= 0.2)
        .sort((a, b) => Number(b.similarity) - Number(a.similarity)).slice(0, count)
      if (!hits.length) return []
      const docs = await tx`select id, title from public.documents where id in ${tx(hits.map((h) => h.document_id as string))}`
      const titles = new Map(docs.map((d) => [d.id as string, d.title as string]))
      return hits.map((h) => ({
        document_id: h.document_id, title: titles.get(h.document_id as string) ?? 'Document', case_id: h.case_id,
        pages: h.page_from == null ? null : h.page_to && h.page_to !== h.page_from ? `${h.page_from}-${h.page_to}` : String(h.page_from),
        similarity: Number(Number(h.similarity).toFixed(3)), excerpt: h.content,
      }))
    },
    async documentMetadata(documentId) {
      const [d] = await tx`
        select d.id, d.title, d.case_id, c.case_number, d.kind, d.category, d.status, d.ingest_status, d.review_status,
               d.page_count, d.size_bytes, d.mime_type, d.file_name, d.source, d.ai_generated, d.created_at, d.updated_at
          from public.documents d left join public.cases c on c.id = d.case_id
         where d.id = ${documentId} and d.organization_id = ${org}`
      return d ?? null
    },
    async pendingApprovals(caseId, limit) {
      return [...await tx`
        select a.id, a.kind, a.title, a.summary, a.risk_level, a.requested_via, a.created_at, a.case_id, c.case_number
          from public.approvals a left join public.cases c on c.id = a.case_id
         where a.organization_id = ${org} and a.status = 'pending'
           ${caseId ? tx`and a.case_id = ${caseId}` : tx``}
         order by a.created_at desc limit ${limit}`]
    },
    async createTask(p) {
      const [t] = await tx`
        insert into public.tasks (organization_id, case_id, title, description, priority, due_date, assignee_id, source)
        values (${org}, ${(p.case_id as string) ?? null}, ${String(p.title)}, ${(p.description as string) ?? null},
                ${String(p.priority ?? 'medium')}, ${(p.due_date as string) ?? null}, ${(p.assignee_id as string) ?? null}, 'ai_agent')
        returning id, case_id, title, status, priority, due_date, assignee_id`
      return t
    },
    async updateTask(taskId, patch) {
      const cols = ['status', 'title', 'description', 'priority', 'due_date'].filter((k) => k in patch)
      const values: Record<string, unknown> = {}
      for (const k of cols) values[k] = patch[k] ?? null
      const [t] = await tx`
        update public.tasks set ${tx(values as Record<string, postgres.ParameterOrJSON<never>>, ...cols)}
         where id = ${taskId} and organization_id = ${org}
        returning id, case_id, title, status, priority, due_date`
      return t ?? null
    },
    async draftEmail({ case_id, subject, body }) {
      const [c] = await tx`
        select c.client_id, cl.email from public.cases c left join public.clients cl on cl.id = c.client_id
         where c.id = ${case_id} and c.organization_id = ${org}`
      if (!c) return null
      const [m] = await tx`
        insert into public.communications (organization_id, case_id, client_id, channel, direction, subject, body, to_address, status, ai_generated)
        values (${org}, ${case_id}, ${c.client_id ?? null}, 'email', 'outbound', ${subject}, ${body}, ${c.email ?? null}, 'pending_approval', true)
        returning id, status, to_address, approval_id`
      return m
    },
    async createDocumentDraft(p) {
      const [d] = await tx`
        insert into public.documents (organization_id, case_id, kind, title, source, category, content, mime_type, status, ai_generated)
        values (${org}, ${p.case_id}, 'draft', ${p.title}, 'ai', ${p.document_type ?? 'Draft'}, ${p.content}, 'text/markdown',
                ${p.submit_for_approval ? 'pending_approval' : 'draft'}, true)
        returning id, title, status, approval_id`
      return d
    },
  }
}
