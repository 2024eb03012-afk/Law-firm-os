// RLS-scoped read-only case tools for the ai-chat tool loop.
// Every query runs via the caller's Supabase client so RLS enforces access.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Embedder } from './embed.ts'
import { retrieveRagCitations } from './rag.ts'
import type { AiToolDefinition, AiToolExecutor } from './types.ts'

export const CASE_TOOLS: AiToolDefinition[] = [
  {
    name: 'get_case_summary',
    description: 'Fetch the case summary, client name, vehicle details, status, priority, and intake date for a case the user can access.',
    input_schema: {
      type: 'object',
      properties: {
        case_id: { type: 'string', description: 'UUID of the case' },
      },
      required: ['case_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_case_documents',
    description: 'List document names, categories, review statuses, and processing statuses for a case.',
    input_schema: {
      type: 'object',
      properties: {
        case_id: { type: 'string', description: 'UUID of the case' },
      },
      required: ['case_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_case_events',
    description: 'List chronological case timeline events (repairs, defects, filings) for a case.',
    input_schema: {
      type: 'object',
      properties: {
        case_id: { type: 'string', description: 'UUID of the case' },
      },
      required: ['case_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_case_tasks',
    description: 'List open and completed tasks for a case.',
    input_schema: {
      type: 'object',
      properties: {
        case_id: { type: 'string', description: 'UUID of the case' },
      },
      required: ['case_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_case_documents',
    description: 'Semantic search over embedded document chunks that the caller is permitted to read.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query text' },
        case_id: { type: 'string', description: 'Optional UUID of the case to filter results' },
        match_count: { type: 'integer', description: 'Number of chunks to return (1-12)' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function createCallerCaseToolExecutor(
  callerClient: SupabaseClient,
  organizationId: string,
  defaultCaseId?: string | null,
  embedder?: Embedder | null,
): AiToolExecutor {
  return async (name, input) => {
    if (name === 'search_case_documents') {
      const query = typeof input.query === 'string' ? input.query.trim() : ''
      if (!query) return { content: 'A non-empty query string is required.', isError: true }
      if (!embedder) return { content: 'Semantic document search is unavailable in this runtime.', isError: true }
      const rawFilterCase = typeof input.case_id === 'string' && input.case_id ? input.case_id : defaultCaseId ?? null
      if (rawFilterCase && !UUID.test(rawFilterCase)) {
        return { content: 'case_id must be a valid UUID.', isError: true }
      }
      const matchCount = typeof input.match_count === 'number' ? Math.min(12, Math.max(1, input.match_count)) : 6
      const citations = await retrieveRagCitations({
        callerClient,
        embedder,
        query,
        organizationId,
        caseId: rawFilterCase,
        matchCount,
      })
      return { content: JSON.stringify(citations) }
    }

    const rawCaseId = typeof input.case_id === 'string' && input.case_id ? input.case_id : defaultCaseId ?? ''
    if (!UUID.test(rawCaseId)) {
      return { content: 'A valid case_id UUID is required.', isError: true }
    }

    if (name === 'get_case_summary') {
      const { data, error } = await callerClient
        .from('case_list')
        .select('id, case_number, title, case_type, status, priority, jurisdiction, intake_date, client_name, attorney_name, vehicle, vin')
        .eq('organization_id', organizationId)
        .eq('id', rawCaseId)
        .maybeSingle()
      if (error) return { content: error.message, isError: true }
      if (!data) return { content: 'Case not found or not accessible.', isError: true }
      return { content: JSON.stringify(data) }
    }

    if (name === 'list_case_documents') {
      const { data, error } = await callerClient
        .from('documents')
        .select('id, title, category, kind, status, ingest_status, review_status, page_count, created_at')
        .eq('organization_id', organizationId)
        .eq('case_id', rawCaseId)
        .order('created_at', { ascending: false })
        .limit(50)
      if (error) return { content: error.message, isError: true }
      return { content: JSON.stringify(data ?? []) }
    }

    if (name === 'list_case_events') {
      const { data, error } = await callerClient
        .from('case_events')
        .select('id, event_date, event_type, title, description, source')
        .eq('organization_id', organizationId)
        .eq('case_id', rawCaseId)
        .order('event_date', { ascending: true })
        .limit(100)
      if (error) return { content: error.message, isError: true }
      return { content: JSON.stringify(data ?? []) }
    }

    if (name === 'list_case_tasks') {
      const { data, error } = await callerClient
        .from('tasks')
        .select('id, title, status, priority, due_date')
        .eq('organization_id', organizationId)
        .eq('case_id', rawCaseId)
        .order('created_at', { ascending: false })
        .limit(50)
      if (error) return { content: error.message, isError: true }
      return { content: JSON.stringify(data ?? []) }
    }

    return { content: `Unknown tool: ${name}`, isError: true }
  }
}
