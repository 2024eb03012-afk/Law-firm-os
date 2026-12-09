// Provider-agnostic AI engine contract for LawFirm OS.
// Runs in both Deno (Edge Functions) and Node (unit tests).

export type AiEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type AiPurpose = 'chat' | 'research' | 'case_analysis' | 'drafting' | 'intake' | 'review'

export type AiContentBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature?: string }
  | { type: 'redacted_thinking'; data: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown>; thoughtSignature?: string }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }

export type AiMessageInput = {
  role: 'user' | 'assistant'
  content: string | AiContentBlock[]
}

export type AiToolDefinition = {
  name: string
  description: string
  input_schema: Record<string, unknown>
}

export type AiToolExecutor = (
  name: string,
  input: Record<string, unknown>,
) => Promise<{ content: string; isError?: boolean }>

export type AiUsageTokens = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export type AiStopReason =
  | 'end_turn'
  | 'max_tokens'
  | 'stop_sequence'
  | 'tool_use'
  | 'pause_turn'
  | 'refusal'
  | 'model_context_window_exceeded'
  | string

export type AiChatParams = {
  model?: string
  system?: string
  messages: AiMessageInput[]
  tools?: AiToolDefinition[]
  effort?: AiEffort
  maxTokens?: number
  // JSON Schema the final text answer must follow; tools still work alongside it.
  outputSchema?: Record<string, unknown>
}

export type AiChatResponse = {
  model: string
  requestId: string | null
  stopReason: AiStopReason | null
  content: AiContentBlock[]
  text: string
  usage: AiUsageTokens
}

export type AiStructuredParams = AiChatParams & {
  schema: Record<string, unknown>
}

export type AiStructuredResponse<T = unknown> = AiChatResponse & {
  parsed: T | null
}

export type AiStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; thinking: string }
  | { type: 'tool_use_start'; id: string; name: string }
  | { type: 'message_complete'; response: AiChatResponse }

export interface AiProvider {
  readonly providerName: string
  readonly defaultModel: string
  readonly fallbackModel: string
  chat(params: AiChatParams): Promise<AiChatResponse>
  stream(params: AiChatParams): AsyncIterable<AiStreamEvent>
  structured<T = unknown>(params: AiStructuredParams): Promise<AiStructuredResponse<T>>
  countTokens(params: Omit<AiChatParams, 'effort' | 'maxTokens'>): Promise<{ inputTokens: number }>
}
