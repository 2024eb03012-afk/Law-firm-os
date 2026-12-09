// Typed client for the Phase 4 ai-chat Edge Function (Claude engine).
// Streams SSE or returns JSON/structured output using the signed-in user's JWT.
import { supabase, supabaseConfig } from '../lib/supabase'
import type { ServiceResult } from './supabase.service'

export type RagCitation = {
  index: number
  documentId: string
  chunkId: string
  title: string
  chunkIndex: number
  pageFrom: number | null
  pageTo: number | null
  similarity: number
  excerpt: string
}

export type AiChatCallInput = {
  organizationId: string
  conversationId?: string | null
  caseId?: string | null
  model?: string | null
  purpose?: 'chat' | 'research' | 'case_analysis' | 'drafting' | 'intake' | 'review'
  message: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  maxTokens?: number
  enableTools?: boolean
  enableRag?: boolean
  outputSchema?: Record<string, unknown> | null
}

export type AiChatResponsePayload = {
  ok: boolean
  conversationId: string
  messageId?: string | null
  runId: string
  model: string
  fallbackModel?: string | null
  stopReason: string | null
  text: string
  parsed?: unknown
  citations?: RagCitation[]
  usage: {
    inputTokens: number
    outputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
  }
  toolCalls?: Array<{ name: string; input: Record<string, unknown>; isError: boolean }>
}

export type AiStreamCallbacks = {
  onStart?: (data: { runId: string; conversationId: string; model: string }) => void
  onDelta?: (text: string) => void
  onThinking?: (thinking: string) => void
  onToolCall?: (data: { id: string; name: string; input: Record<string, unknown> }) => void
  onRefusal?: (data: { primaryModel: string; fallbackModel: string; message: string }) => void
  onDone?: (data: AiChatResponsePayload) => void
}

export type AiConversationRow = {
  id: string
  title: string | null
  purpose: string
  case_id: string | null
  model: string
  last_message_at: string | null
  created_at: string
  updated_at?: string
}

export type AiMessageRow = {
  id: string
  role: 'user' | 'assistant' | 'tool' | 'system'
  text_content: string | null
  model: string | null
  stop_reason: string | null
  citations: RagCitation[] | null
  feedback: 1 | -1 | null
  feedback_note: string | null
  created_at: string
}

async function functionErrorMessage(error: unknown): Promise<string> {
  const err = error as { message?: string; context?: Response }
  if (err?.context && typeof err.context.json === 'function') {
    try {
      const body = (await err.context.json()) as { error?: string }
      if (body?.error) return body.error
    } catch {
      // fall through
    }
  }
  return err?.message || 'AI request failed'
}

export const aiService = {
  async sendMessage(input: AiChatCallInput): Promise<ServiceResult<AiChatResponsePayload>> {
    if (!supabase) return { data: null, error: 'Supabase is not configured for this environment' }
    const { data, error } = await supabase.functions.invoke('ai-chat', {
      body: { ...input, stream: false },
    })
    if (error) return { data: null, error: await functionErrorMessage(error) }
    return { data: data as AiChatResponsePayload, error: null }
  },

  async streamMessage(
    input: AiChatCallInput,
    callbacks: AiStreamCallbacks,
  ): Promise<ServiceResult<AiChatResponsePayload>> {
    try {
      const publishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim()
      if (!supabase || !supabaseConfig.configured || !publishableKey) {
        return { data: null, error: 'Supabase is not configured for this environment' }
      }
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (!token) return { data: null, error: 'Sign in to use the AI assistant' }

      const res = await fetch(`${supabaseConfig.url}/functions/v1/ai-chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: publishableKey,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ...input, stream: true }),
      })
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string }
        return { data: null, error: json?.error || `AI stream failed (${res.status})` }
      }
      if (!res.body) return { data: null, error: 'AI stream body was empty' }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let donePayload: AiChatResponsePayload | null = null
      let streamError: string | null = null

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const frames = buffer.split('\n\n')
        buffer = frames.pop() ?? ''

        for (const frame of frames) {
          const eventLine = frame.split('\n').find((l) => l.startsWith('event: '))
          const dataLine = frame.split('\n').find((l) => l.startsWith('data: '))
          if (!eventLine || !dataLine) continue
          const event = eventLine.slice(7).trim()
          const payload = JSON.parse(dataLine.slice(6)) as Record<string, unknown>

          if (event === 'run_started') callbacks.onStart?.(payload as Parameters<NonNullable<AiStreamCallbacks['onStart']>>[0])
          else if (event === 'delta') callbacks.onDelta?.(String(payload.text ?? ''))
          else if (event === 'thinking') callbacks.onThinking?.(String(payload.thinking ?? ''))
          else if (event === 'tool_call') callbacks.onToolCall?.(payload as Parameters<NonNullable<AiStreamCallbacks['onToolCall']>>[0])
          else if (event === 'refusal') callbacks.onRefusal?.(payload as Parameters<NonNullable<AiStreamCallbacks['onRefusal']>>[0])
          else if (event === 'done') {
            donePayload = payload as unknown as AiChatResponsePayload
            callbacks.onDone?.(donePayload)
          } else if (event === 'error') {
            streamError = String(payload.error ?? 'AI stream failed')
          }
        }
      }

      if (streamError) return { data: null, error: streamError }
      if (!donePayload) return { data: null, error: 'AI stream ended before completion' }
      return { data: donePayload, error: null }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'AI stream failed' }
    }
  },

  async submitFeedback(
    messageId: string,
    feedback: 1 | -1 | null,
    feedbackNote?: string | null,
  ): Promise<ServiceResult<true>> {
    if (!supabase) return { data: null, error: 'Supabase is not configured for this environment' }
    const { data, error } = await supabase
      .from('ai_messages')
      .update({
        feedback,
        feedback_note: feedbackNote?.trim() || null,
      })
      .eq('id', messageId)
      .select('id')
    if (error) return { data: null, error: error.message }
    return data?.length ? { data: true, error: null } : { data: null, error: 'Message not found or feedback not permitted' }
  },

  async listConversations(
    organizationId: string,
    caseId?: string | null,
    options?: { purpose?: AiChatCallInput['purpose'] },
  ): Promise<ServiceResult<AiConversationRow[]>> {
    if (!supabase) return { data: null, error: 'Supabase is not configured for this environment' }
    let q = supabase
      .from('ai_conversations')
      .select('id, title, purpose, case_id, model, last_message_at, created_at, updated_at')
      .eq('organization_id', organizationId)
      .eq('status', 'active')
      .order('updated_at', { ascending: false })
      .limit(30)
    if (caseId) q = q.eq('case_id', caseId)
    if (options?.purpose) q = q.eq('purpose', options.purpose)
    const { data, error } = await q
    return error ? { data: null, error: error.message } : { data: (data ?? []) as AiConversationRow[], error: null }
  },

  async listMessages(conversationId: string): Promise<ServiceResult<AiMessageRow[]>> {
    if (!supabase) return { data: null, error: 'Supabase is not configured for this environment' }
    const { data, error } = await supabase
      .from('ai_messages')
      .select('id, role, text_content, model, stop_reason, citations, feedback, feedback_note, created_at')
      .eq('conversation_id', conversationId)
      .in('role', ['user', 'assistant'])
      .order('created_at', { ascending: true })
    return error ? { data: null, error: error.message } : { data: (data ?? []) as AiMessageRow[], error: null }
  },

  async deleteConversation(conversationId: string): Promise<ServiceResult<boolean>> {
    if (!supabase) return { data: null, error: 'Supabase is not configured for this environment' }
    const { error } = await supabase.from('ai_conversations').delete().eq('id', conversationId)
    return error ? { data: null, error: error.message } : { data: true, error: null }
  },
}
