// Contracts between the agent runner, the database and the tools.
// The runner depends only on these, so it is tested with in-memory fakes.
import type { AiEffort, AiMessageInput, AiUsageTokens } from '../ai/types.ts'
import type { FinalizeKind } from './definitions.ts'

export type ExecutionRow = {
  id: string
  organization_id: string
  agent_id: string
  case_id: string | null
  requested_by: string | null
  status: string
  input: Record<string, unknown>
  state: Partial<AgentRunState>
  current_step: number
  attempt: number
  max_attempts: number
}

export type AgentRow = {
  id: string
  key: string
  name: string
  system_prompt: string
  model: string | null
  effort: AiEffort
  tools: string[]
  required_permission: string
  requires_approval: boolean
  max_steps: number
  enabled: boolean
  version: number
}

// Checkpoint saved after every model turn. The configuration is frozen on the
// first step so a resumed run replays exactly the conversation it started.
export type AgentRunState = {
  v: 1
  frozen: {
    system: string
    tools: string[]
    model: string | null
    effort: AiEffort
    maxSteps: number
    maxTokens: number
    agentVersion: number
  }
  messages: AiMessageInput[]
  turns: number
  usage: AiUsageTokens
  toolCalls: Array<{ name: string; isError: boolean; at: string }>
}

export type CaseSummary = Record<string, unknown> & { client_id?: string | null }

export type ChunkHit = {
  chunk_id: string
  document_id: string
  case_id: string | null
  chunk_index: number
  content: string
  page_from: number | null
  page_to: number | null
  similarity: number
  title: string
}

export type DocumentText = {
  id: string
  title: string
  case_id: string | null
  kind: string
  category: string | null
  text: string
  totalChars: number
}

// Reads made as the requesting user, so RLS decides what comes back.
export interface AgentData {
  caseSummary(caseId: string): Promise<CaseSummary | null>
  caseEvents(caseId: string): Promise<unknown[]>
  caseTasks(caseId: string): Promise<unknown[]>
  caseDocuments(caseId: string): Promise<unknown[]>
  searchChunks(embedding: string, caseId: string | null, count: number): Promise<ChunkHit[]>
  documentText(documentId: string, offset: number, limit: number): Promise<DocumentText | null>
}

export type RunScope = {
  organizationId: string
  caseId: string | null
  userId: string
}

export type AuthorizationResult = { ok: true } | { ok: false; reason: string }

export type FinalizeRequest = {
  execution: ExecutionRow
  agent: AgentRow
  kind: FinalizeKind
  input: Record<string, unknown>
  output: Record<string, unknown>
  state: AgentRunState
}

export type FinalizeResult = 'done' | 'lost'

export type AiRunLog = {
  execution: ExecutionRow
  agentKey: string
  model: string
  status: 'succeeded' | 'failed' | 'refused'
  usage: AiUsageTokens
  latencyMs: number
  stopReason: string | null
  fallbackModel: string | null
  requestId: string | null
  error: string | null
}

// Durable queue and the user-scoped data layer (Postgres in production).
export interface AgentBackend {
  loadAgent(organizationId: string, agentId: string): Promise<AgentRow | null>
  authorize(execution: ExecutionRow, agent: AgentRow): Promise<AuthorizationResult>
  withData<T>(scope: RunScope, fn: (data: AgentData) => Promise<T>): Promise<T>
  // false: the run was cancelled or another worker took it over
  checkpoint(execution: ExecutionRow, state: AgentRunState, step: number): Promise<boolean>
  // give the slot back and continue on the next worker pass (time budget used up)
  yieldRun(execution: ExecutionRow, state: AgentRunState, step: number): Promise<boolean>
  fail(execution: ExecutionRow, error: string, retryable: boolean): Promise<void>
  finalize(request: FinalizeRequest): Promise<FinalizeResult>
  logAiRun(log: AiRunLog): Promise<void>
}
