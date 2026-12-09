// AI agents (Phase 6): list the organization's agents, start runs, follow
// their progress and cancel them.
//
// A run is a row in agent_executions. Inserting it is all the browser does:
// the database checks the agent is enabled, that the user holds the agent's
// permission and can read the matter, then wakes the agent-worker Edge
// Function, which does the work as this user. Drafts the agents produce go to
// the Approval Center; nothing is sent or filed.
import { supabase } from '../lib/supabase'
import { dataOrganization } from '../lib/live'
import { friendlyError } from './team.service'
import type { Tables } from '../types/database.types'

type Result<T> = T | { error: string }

export type AgentSummary = Pick<
  Tables<'agents'>,
  'id' | 'key' | 'name' | 'description' | 'effort' | 'tools' | 'requires_approval' | 'enabled' | 'input_schema' | 'version'
>

export type AgentRunStatus = Tables<'agent_executions'>['status']

export type AgentRun = {
  id: string
  agentId: string
  agentKey: string | null
  agentName: string | null
  caseId: string | null
  requestedBy: string | null
  status: AgentRunStatus
  input: unknown
  result: unknown
  artifacts: Record<string, unknown>
  approvalId: string | null
  error: string | null
  attempt: number
  maxAttempts: number
  turns: number
  createdAt: string
  finishedAt: string | null
}

export const ACTIVE_RUN_STATUSES: AgentRunStatus[] = ['queued', 'running']

function sb() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}
function org(): string {
  const id = dataOrganization()
  if (!id) throw new Error('No active organization')
  return id
}

const RUN_COLUMNS = 'id, agent_id, case_id, requested_by, status, input, output, state, approval_id, error, attempt, max_attempts, created_at, finished_at, agents(key, name)'

type RunRow = {
  id: string; agent_id: string; case_id: string | null; requested_by: string | null; status: AgentRunStatus; input: unknown
  output: { result?: unknown; artifacts?: Record<string, unknown> } | null
  state: { turns?: number } | null
  approval_id: string | null; error: string | null; attempt: number; max_attempts: number
  created_at: string; finished_at: string | null
  agents: { key: string; name: string } | null
}

function toRun(r: RunRow): AgentRun {
  return {
    id: r.id, agentId: r.agent_id, agentKey: r.agents?.key ?? null, agentName: r.agents?.name ?? null,
    caseId: r.case_id, requestedBy: r.requested_by, status: r.status, input: r.input,
    result: r.output?.result ?? null, artifacts: r.output?.artifacts ?? {},
    approvalId: r.approval_id, error: r.error, attempt: r.attempt, maxAttempts: r.max_attempts,
    turns: r.state?.turns ?? 0, createdAt: r.created_at, finishedAt: r.finished_at,
  }
}

export const agentsService = {
  async listAgents(): Promise<Result<AgentSummary[]>> {
    try {
      const { data, error } = await sb()
        .from('agents')
        .select('id, key, name, description, effort, tools, requires_approval, enabled, input_schema, version')
        .eq('organization_id', org())
        .order('name')
      if (error) throw error
      return data ?? []
    } catch (e) {
      return { error: friendlyError(e) }
    }
  },

  /** Starts a run. The same idempotencyKey never starts a second run (safe to retry). */
  async startRun(p: { agentId: string; caseId?: string | null; input: Record<string, unknown>; idempotencyKey?: string }): Promise<Result<AgentRun>> {
    try {
      const key = p.idempotencyKey ?? crypto.randomUUID()
      const { data, error } = await sb()
        .from('agent_executions')
        .insert({ organization_id: org(), agent_id: p.agentId, case_id: p.caseId ?? null, input: p.input as never, idempotency_key: `ui-${key}` })
        .select(RUN_COLUMNS)
        .single()
      if (error?.code === '23505') {
        const existing = await sb().from('agent_executions').select(RUN_COLUMNS)
          .eq('organization_id', org()).eq('idempotency_key', `ui-${key}`).single()
        if (existing.error) throw existing.error
        return toRun(existing.data as unknown as RunRow)
      }
      if (error) throw error
      return toRun(data as unknown as RunRow)
    } catch (e) {
      return { error: friendlyError(e) }
    }
  },

  async listRuns(p: { caseId?: string | null; agentId?: string; limit?: number } = {}): Promise<Result<AgentRun[]>> {
    try {
      let q = sb().from('agent_executions').select(RUN_COLUMNS).eq('organization_id', org())
      if (p.caseId) q = q.eq('case_id', p.caseId)
      if (p.agentId) q = q.eq('agent_id', p.agentId)
      const { data, error } = await q.order('created_at', { ascending: false }).limit(Math.min(p.limit ?? 25, 100))
      if (error) throw error
      return (data as unknown as RunRow[]).map(toRun)
    } catch (e) {
      return { error: friendlyError(e) }
    }
  },

  async getRun(id: string): Promise<Result<AgentRun>> {
    try {
      const { data, error } = await sb().from('agent_executions').select(RUN_COLUMNS).eq('id', id).single()
      if (error) throw error
      return toRun(data as unknown as RunRow)
    } catch (e) {
      return { error: friendlyError(e) }
    }
  },

  /** Cancels a queued, running or waiting run. A waiting run's draft goes back to draft and its approval is withdrawn. */
  async cancelRun(id: string): Promise<Result<{ ok: true }>> {
    try {
      const { error } = await sb().from('agent_executions').update({ status: 'cancelled' }).eq('id', id)
      if (error) throw error
      return { ok: true }
    } catch (e) {
      return { error: friendlyError(e) }
    }
  },
}
