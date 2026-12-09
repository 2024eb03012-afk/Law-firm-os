// Postgres implementation of AgentBackend for the agent-worker Edge Function.
//
// The worker connects directly to Postgres (SUPABASE_DB_URL). Queue
// bookkeeping calls the private agent_* functions. Everything an agent reads
// or writes runs inside a transaction that switches to the `authenticated`
// role with the requesting user's id in request.jwt.claims, exactly as
// PostgREST does for a signed-in request. RLS, guards and audit triggers
// therefore treat it as that user's own action.
import type postgres from 'postgres'
import type { AiUsageTokens } from '../ai/types.ts'
import type {
  AgentBackend,
  AgentData,
  AgentRow,
  AgentRunState,
  AiRunLog,
  AuthorizationResult,
  ChunkHit,
  DocumentText,
  ExecutionRow,
  FinalizeRequest,
  FinalizeResult,
  RunScope,
} from './types.ts'

type Sql = postgres.Sql
type Tx = postgres.TransactionSql

const LEASE_SECONDS = 300

async function actAsUser(tx: Tx, userId: string) {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true),
                  set_config('request.jwt.claim.sub', ${userId}, true)`
  await tx.unsafe('set local role authenticated')
}

async function actAsWorker(tx: Tx) {
  await tx.unsafe('reset role')
  await tx`select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true)`
}

function userData(tx: Tx, scope: RunScope): AgentData {
  const org = scope.organizationId
  return {
    async caseSummary(caseId) {
      const rows = await tx`
        select l.id, l.case_number, l.title, l.case_type, l.status, l.priority, l.jurisdiction, l.intake_date,
               l.client_id, l.client_name, l.lead_attorney_id is not null as lead_attorney_assigned,
               l.attorney_name as lead_attorney_name, l.vehicle, l.vin, c.description
          from public.case_list l join public.cases c on c.id = l.id
         where l.organization_id = ${org} and l.id = ${caseId}`
      return rows[0] ?? null
    },
    async caseEvents(caseId) {
      return [...await tx`
        select id, event_date, event_type, title, description, source from public.case_events
         where organization_id = ${org} and case_id = ${caseId} order by event_date asc limit 200`]
    },
    async caseTasks(caseId) {
      return [...await tx`
        select id, title, status, priority, due_date from public.tasks
         where organization_id = ${org} and case_id = ${caseId} order by created_at desc limit 100`]
    },
    async caseDocuments(caseId) {
      return [...await tx`
        select id, title, category, kind, status, ingest_status, page_count, created_at from public.documents
         where organization_id = ${org} and case_id = ${caseId} order by created_at desc limit 100`]
    },
    async searchChunks(embedding, caseId, count) {
      // the matter's chunks, plus firm knowledge (case_id null); RLS filters both
      const rows = await tx<Array<Omit<ChunkHit, 'title'>>>`
        select m.chunk_id, m.document_id, m.case_id, m.chunk_index, m.content, m.page_from, m.page_to, m.similarity
          from public.match_document_chunks(${embedding}::extensions.vector(384), ${count * 4}, ${org}, null) m
         where m.case_id is null ${caseId ? tx`or m.case_id = ${caseId}` : tx``}`
      const hits = rows
        .filter((r) => Number(r.similarity) >= 0.2)
        .sort((a, b) => Number(b.similarity) - Number(a.similarity))
        .slice(0, count)
      if (hits.length === 0) return []
      const ids = [...new Set(hits.map((h) => h.document_id))]
      const docs = await tx`select id, title from public.documents where id in ${tx(ids)}`
      const titles = new Map(docs.map((d) => [d.id as string, d.title as string]))
      return hits.map((h) => ({ ...h, similarity: Number(h.similarity), title: titles.get(h.document_id) ?? 'Document' }))
    },
    async documentText(documentId, offset, limit): Promise<DocumentText | null> {
      const docs = await tx`
        select id, title, case_id, kind, category, content from public.documents
         where id = ${documentId} and organization_id = ${org}
           and (case_id is null ${scope.caseId ? tx`or case_id = ${scope.caseId}` : tx``})`
      const doc = docs[0]
      if (!doc) return null
      let full = typeof doc.content === 'string' ? doc.content : ''
      if (!full) {
        const chunks = await tx`
          select content, page_from from public.document_chunks where document_id = ${documentId} order by chunk_index`
        full = chunks
          .map((c) => (c.page_from ? `[page ${c.page_from}]\n${c.content}` : String(c.content)))
          .join('\n\n')
      }
      return {
        id: doc.id, title: doc.title, case_id: doc.case_id, kind: doc.kind, category: doc.category,
        text: full.slice(offset, offset + limit), totalChars: full.length,
      }
    },
  }
}

function summaryLine(agentName: string, executionId: string) {
  return `Prepared by ${agentName} (run ${executionId.slice(0, 8)}). Review before approving.`
}

export function createPgAgentBackend(sql: Sql, workerId: string): AgentBackend {
  return {
    async loadAgent(organizationId, agentId) {
      const rows = await sql<AgentRow[]>`
        select id, key, name, system_prompt, model, effort, tools, required_permission, requires_approval,
               max_steps, enabled, version
          from public.agents where organization_id = ${organizationId} and id = ${agentId}`
      return rows[0] ?? null
    },

    async authorize(execution, agent): Promise<AuthorizationResult> {
      return await sql.begin(async (tx) => {
        await actAsUser(tx, execution.requested_by!)
        const [r] = await tx`
          select private.is_org_member(${execution.organization_id}) as member,
                 private.has_permission(${execution.organization_id}, ${agent.required_permission}) as allowed,
                 (${execution.case_id}::uuid is null or private.can_access_case(${execution.case_id}::uuid)) as matter`
        if (!r.member) return { ok: false, reason: 'The person who started this run is no longer an active member' }
        if (!r.allowed) return { ok: false, reason: 'The person who started this run is no longer allowed to run this agent' }
        if (!r.matter) return { ok: false, reason: 'The person who started this run no longer has access to this matter' }
        return { ok: true }
      }) as AuthorizationResult
    },

    async withData(scope, fn) {
      return await sql.begin(async (tx) => {
        await actAsUser(tx, scope.userId)
        return await fn(userData(tx, scope))
      }) as Awaited<ReturnType<typeof fn>>
    },

    async checkpoint(execution, state, step) {
      const [r] = await sql`select private.agent_checkpoint(${execution.id}, ${workerId}, ${sql.json(state as never)}, ${step}, ${LEASE_SECONDS}) as ok`
      return Boolean(r.ok)
    },

    async yieldRun(execution, state, step) {
      const [r] = await sql`select private.agent_yield(${execution.id}, ${workerId}, ${sql.json(state as never)}, ${step}) as ok`
      return Boolean(r.ok)
    },

    async fail(execution, error, retryable) {
      await sql`select private.agent_fail(${execution.id}, ${workerId}, ${error}, ${retryable})`
    },

    async logAiRun(log: AiRunLog) {
      const u: AiUsageTokens = log.usage
      await sql`
        insert into public.ai_runs (organization_id, user_id, agent_execution_id, case_id, purpose, provider, model, status,
                                    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, latency_ms,
                                    stop_reason, fallback_model, request_id, error, finished_at)
        values (${log.execution.organization_id}, ${log.execution.requested_by}, ${log.execution.id}, ${log.execution.case_id},
                ${'agent.' + log.agentKey}, 'anthropic', ${log.model}, ${log.status},
                ${u.inputTokens}, ${u.outputTokens}, ${u.cacheReadTokens}, ${u.cacheWriteTokens}, ${Math.max(0, Math.round(log.latencyMs))},
                ${log.stopReason}, ${log.fallbackModel}, ${log.requestId}, ${log.error}, now())`
    },

    async finalize(req: FinalizeRequest): Promise<FinalizeResult> {
      const { execution: ex, agent, kind, output } = req
      const org = ex.organization_id
      class Lost extends Error {}
      try {
        await sql.begin(async (tx) => {
          const artifacts: Record<string, unknown> = {}
          let approvalId: string | null = null
          let extractionAllowed = false
          // drafts go to the Approval Center unless the person asked to edit them first
          const draftStatus = req.input.submit_for_approval === false ? 'draft' : 'pending_approval'

          // --- as the requesting user: RLS and guards decide ---
          await actAsUser(tx, ex.requested_by!)
          if (kind === 'draft_document') {
            const [d] = await tx`
              insert into public.documents (organization_id, case_id, kind, title, source, category, content, mime_type,
                                            status, ai_generated)
              values (${org}, ${ex.case_id}, 'draft', ${String(output.title).slice(0, 300) || 'Untitled draft'}, 'ai',
                      ${String(req.input.document_type ?? 'other').slice(0, 100)}, ${String(output.content)}, 'text/markdown',
                      ${draftStatus}, true)
              returning id, approval_id`
            artifacts.document_id = d.id
            approvalId = d.approval_id
          } else if (kind === 'draft_communication') {
            // the recipient comes from the client record, never from the model
            const [c] = await tx`
              select c.client_id, cl.email from public.cases c left join public.clients cl on cl.id = c.client_id
               where c.id = ${ex.case_id}`
            const [m] = await tx`
              insert into public.communications (organization_id, case_id, client_id, channel, direction, subject, body,
                                                 to_address, status, ai_generated)
              values (${org}, ${ex.case_id}, ${c?.client_id ?? null}, 'email', 'outbound', ${String(output.subject).slice(0, 300)},
                      ${String(output.body)}, ${c?.email ?? null}, ${draftStatus}, true)
              returning id, approval_id`
            artifacts.communication_id = m.id
            artifacts.to_address = c?.email ?? null
            approvalId = m.approval_id
          } else if (kind === 'document_extraction') {
            const [r] = await tx`
              select d.id, d.case_id,
                     case when d.case_id is null then private.has_permission(d.organization_id, 'knowledge.manage')
                          else private.can_edit_case(d.case_id) and private.has_permission(d.organization_id, 'documents.upload')
                     end as can_edit
                from public.documents d where d.id = ${String(req.input.document_id)}`
            extractionAllowed = Boolean(r?.can_edit)
            artifacts.document_id = r?.id ?? null
            artifacts.extraction_saved = extractionAllowed
          }
          if (agent.requires_approval && (kind === 'record' || kind === 'document_extraction')) {
            const [a] = await tx`
              insert into public.approvals (organization_id, case_id, kind, title, summary, entity_type, entity_id, payload, risk_level)
              values (${org}, ${ex.case_id}, 'agent_action', ${`Review ${agent.name} result`.slice(0, 300)},
                      ${summaryLine(agent.name, ex.id)}, 'agent_execution', ${ex.id},
                      ${tx.json({ agent: agent.key, output } as never)}, 'low')
              returning id`
            approvalId = a.id
          }

          // --- as the worker ---
          await actAsWorker(tx)
          if (approvalId) {
            await tx`update public.approvals set requested_via = 'agent', summary = ${summaryLine(agent.name, ex.id)}
                      where id = ${approvalId}`
          }
          if (kind === 'document_extraction' && extractionAllowed) {
            await tx`
              update public.documents
                 set extracted = extracted || ${tx.json({ agent_extraction: output, agent_execution_id: ex.id, extracted_at: new Date().toISOString() } as never)}
               where id = ${String(req.input.document_id)} and organization_id = ${org}`
          }
          const result = {
            result: output,
            artifacts,
            approval_id: approvalId,
            turns: req.state.turns,
            usage: req.state.usage,
          }
          const [done] = await tx`
            select private.agent_complete(${ex.id}, ${workerId}, ${tx.json(result as never)},
                                          ${tx.json(req.state as never)}, ${approvalId}) as ok`
          // cancelled meanwhile, or another worker owns it: roll everything back
          if (!done.ok) throw new Lost()
        })
        return 'done'
      } catch (err) {
        if (err instanceof Lost) return 'lost'
        throw err
      }
    },
  }
}

export type ClaimedExecution = ExecutionRow

export async function claimExecutions(sql: Sql, workerId: string, maxJobs: number): Promise<ExecutionRow[]> {
  const rows = await sql<ExecutionRow[]>`
    select id, organization_id, agent_id, case_id, requested_by, status, input, state, current_step, attempt, max_attempts
      from private.agent_claim(${workerId}, ${LEASE_SECONDS}, ${maxJobs})`
  return [...rows].map((r) => ({ ...r, state: (r.state ?? {}) as Partial<AgentRunState> }))
}
