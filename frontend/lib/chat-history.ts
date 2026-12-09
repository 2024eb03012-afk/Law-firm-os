import type { AiConversationRow, AiMessageRow, RagCitation } from '../services/ai.service'

export type ChatHistoryItem = {
  id: string
  caseId: string | null
  title: string
  caseLabel: string | null
  timestamp: string
}

export type ChatTranscriptMessage = {
  role: 'user' | 'assistant'
  content: string
  sources?: string[]
  model?: string | null
  messageId?: string | null
  streaming?: boolean
  feedback?: 1 | -1 | null
}

export function formatCitationLabel(c: RagCitation): string {
  const pages = c.pageFrom
    ? c.pageTo && c.pageTo !== c.pageFrom
      ? `, pp. ${c.pageFrom}–${c.pageTo}`
      : `, p. ${c.pageFrom}`
    : ''
  return `[${c.index}] ${c.title}${pages}`
}

export function mapLiveMessages(rows: AiMessageRow[]): ChatTranscriptMessage[] {
  return rows
    .filter((r): r is AiMessageRow & { role: 'user' | 'assistant' } => r.role === 'user' || r.role === 'assistant')
    .map((r) => {
      const citations = Array.isArray(r.citations) ? r.citations : []
      return {
        role: r.role,
        content: r.text_content ?? '',
        sources: citations.length > 0 ? citations.map(formatCitationLabel) : undefined,
        model: r.model ?? null,
        messageId: r.id,
        feedback: r.feedback ?? null,
      }
    })
}

export type DemoConversationRow = {
  id: number | string
  case_id: number | string | null
  title: string | null
  created_at: string
  last_message_at?: string | null
  case_number?: string | null
  client_name?: string | null
}

export type DemoMessageRow = {
  id: number | string
  role: string
  content: string
  sources?: string | null
  created_at: string
}

export function mapDemoMessages(rows: DemoMessageRow[]): ChatTranscriptMessage[] {
  return rows
    .filter((r) => r.role === 'user' || r.role === 'assistant')
    .map((r) => ({
      role: r.role === 'assistant' ? 'assistant' : 'user',
      content: r.content,
      sources: r.sources ? r.sources.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    }))
}

export function mapLiveConversations(
  rows: AiConversationRow[],
  caseLookup: Map<string, { caseNumber: string; clientName: string }>,
): ChatHistoryItem[] {
  return rows.map((r) => {
    const cid = r.case_id ? String(r.case_id) : null
    const info = cid ? caseLookup.get(cid) : undefined
    return {
      id: r.id,
      caseId: cid,
      title: r.title?.trim() || 'Untitled conversation',
      caseLabel: info ? `${info.caseNumber} · ${info.clientName}` : null,
      timestamp: r.last_message_at || r.updated_at || r.created_at,
    }
  })
}

export function mapDemoConversations(rows: DemoConversationRow[]): ChatHistoryItem[] {
  return rows.map((r) => ({
    id: String(r.id),
    caseId: r.case_id !== null && r.case_id !== undefined ? String(r.case_id) : null,
    title: r.title?.trim() || 'Untitled conversation',
    caseLabel: r.case_number ? (r.client_name ? `${r.case_number} · ${r.client_name}` : r.case_number) : null,
    timestamp: r.last_message_at || r.created_at,
  }))
}

export function formatHistoryTime(iso: string, now = Date.now()): string {
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return ''
  const diffMin = Math.max(0, Math.floor((now - ts) / 60000))
  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDays = Math.floor(diffHr / 24)
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return `${diffDays}d ago`
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
