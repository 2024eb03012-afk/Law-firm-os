// Tools agents may call. All are read-only and bound to the run: the matter
// comes from the run, never from the model, so an agent cannot reach another
// matter even when the requesting user could. Every read runs as the
// requesting user, so RLS applies on top.
import type { Embedder } from '../ai/embed.ts'
import { toPgVector } from '../ai/embed.ts'
import type { AiToolDefinition, AiToolExecutor } from '../ai/types.ts'
import type { AgentBackend, RunScope } from './types.ts'

export const AGENT_TOOL_NAMES = [
  'get_case_summary',
  'list_case_events',
  'list_case_tasks',
  'list_case_documents',
  'search_documents',
  'read_document',
] as const
export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number]

const noInput = { type: 'object', properties: {}, additionalProperties: false }

export const AGENT_TOOLS: Record<AgentToolName, AiToolDefinition> = {
  get_case_summary: {
    name: 'get_case_summary',
    description: "Summary of this run's matter: number, type, status, priority, jurisdiction, client, lead attorney, vehicle, description.",
    input_schema: noInput,
  },
  list_case_events: {
    name: 'list_case_events',
    description: "The matter's timeline events in date order (repairs, defects, filings, contacts).",
    input_schema: noInput,
  },
  list_case_tasks: {
    name: 'list_case_tasks',
    description: "The matter's tasks with status, priority and due date.",
    input_schema: noInput,
  },
  list_case_documents: {
    name: 'list_case_documents',
    description: "Documents on the matter with id, title, category, status and whether their text is searchable.",
    input_schema: noInput,
  },
  search_documents: {
    name: 'search_documents',
    description: "Semantic search over the matter's processed documents and the firm's knowledge documents. Returns excerpts with document id, title and pages.",
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look for, in plain words' },
        match_count: { type: 'integer', description: 'How many excerpts to return, 1 to 10 (default 6)' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  read_document: {
    name: 'read_document',
    description: 'Read the text of one document on the matter (or a firm knowledge document), in pages of up to 20,000 characters.',
    input_schema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document id from list_case_documents or search_documents' },
        offset: { type: 'integer', description: 'Character offset to continue from (default 0)' },
      },
      required: ['document_id'],
      additionalProperties: false,
    },
  },
}

export const MAX_TOOL_RESULT_CHARS = 24000
const READ_PAGE_CHARS = 20000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function toolDefinitions(names: string[]): AiToolDefinition[] {
  return names
    .filter((n): n is AgentToolName => (AGENT_TOOL_NAMES as readonly string[]).includes(n))
    .map((n) => AGENT_TOOLS[n])
}

function clip(value: unknown): string {
  const s = typeof value === 'string' ? value : JSON.stringify(value)
  return s.length > MAX_TOOL_RESULT_CHARS ? s.slice(0, MAX_TOOL_RESULT_CHARS) + '\n[truncated]' : s
}

export function createAgentToolExecutor(opts: {
  backend: AgentBackend
  scope: RunScope
  allowed: string[]
  embedder: Embedder | null
}): AiToolExecutor {
  const { backend, scope } = opts
  const needCase = () => (scope.caseId ? null : { content: 'This run is not tied to a matter.', isError: true })

  return async (name, input) => {
    if (!opts.allowed.includes(name)) {
      return { content: `Tool ${name} is not available to this agent.`, isError: true }
    }
    switch (name) {
      case 'get_case_summary': {
        const missing = needCase(); if (missing) return missing
        const row = await backend.withData(scope, (d) => d.caseSummary(scope.caseId!))
        return row ? { content: clip(row) } : { content: 'Matter not found or no longer accessible.', isError: true }
      }
      case 'list_case_events': {
        const missing = needCase(); if (missing) return missing
        return { content: clip(await backend.withData(scope, (d) => d.caseEvents(scope.caseId!))) }
      }
      case 'list_case_tasks': {
        const missing = needCase(); if (missing) return missing
        return { content: clip(await backend.withData(scope, (d) => d.caseTasks(scope.caseId!))) }
      }
      case 'list_case_documents': {
        const missing = needCase(); if (missing) return missing
        return { content: clip(await backend.withData(scope, (d) => d.caseDocuments(scope.caseId!))) }
      }
      case 'search_documents': {
        const query = typeof input.query === 'string' ? input.query.trim().slice(0, 1000) : ''
        if (!query) return { content: 'query is required.', isError: true }
        if (!opts.embedder) return { content: 'Document search is unavailable right now.', isError: true }
        const count = typeof input.match_count === 'number' ? Math.min(10, Math.max(1, Math.round(input.match_count))) : 6
        const vector = toPgVector(await opts.embedder.embed(query))
        const hits = await backend.withData(scope, (d) => d.searchChunks(vector, scope.caseId, count))
        if (hits.length === 0) return { content: 'No matching document text found.' }
        return {
          content: clip(hits.map((h) => ({
            document_id: h.document_id,
            title: h.title,
            scope: h.case_id ? 'matter' : 'firm knowledge',
            pages: h.page_from === null ? null : h.page_to && h.page_to !== h.page_from ? `${h.page_from}-${h.page_to}` : String(h.page_from),
            similarity: Number(h.similarity.toFixed(3)),
            excerpt: h.content,
          }))),
        }
      }
      case 'read_document': {
        const id = typeof input.document_id === 'string' ? input.document_id.trim() : ''
        if (!UUID.test(id)) return { content: 'document_id must be a document UUID.', isError: true }
        const offset = typeof input.offset === 'number' && input.offset > 0 ? Math.floor(input.offset) : 0
        const doc = await backend.withData(scope, (d) => d.documentText(id, offset, READ_PAGE_CHARS))
        if (!doc) return { content: 'Document not found, not on this matter, or not accessible.', isError: true }
        if (!doc.text) return { content: `"${doc.title}" has no extracted text yet. It must be processed first.`, isError: true }
        const end = offset + doc.text.length
        return {
          content: clip({
            document_id: doc.id, title: doc.title, category: doc.category,
            characters: `${offset}-${end} of ${doc.totalChars}`,
            next_offset: end < doc.totalChars ? end : null,
            text: doc.text,
          }),
        }
      }
      default:
        return { content: `Unknown tool: ${name}`, isError: true }
    }
  }
}
