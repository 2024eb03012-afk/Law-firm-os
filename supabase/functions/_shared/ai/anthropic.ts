// Anthropic Claude implementation of AiProvider using @anthropic-ai/sdk.
import Anthropic from '@anthropic-ai/sdk'
import { extractTextFromBlocks } from './provider.ts'
import { RequestError } from './schema.ts'
import type {
  AiChatParams,
  AiChatResponse,
  AiContentBlock,
  AiMessageInput,
  AiProvider,
  AiStreamEvent,
  AiStructuredParams,
  AiStructuredResponse,
  AiUsageTokens,
} from './types.ts'

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5'
export const DEFAULT_FALLBACK_MODEL = 'claude-sonnet-5-5'

function mapAnthropicError(err: unknown): RequestError {
  if (err instanceof RequestError) return err
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 502
  const message = err instanceof Error ? err.message : 'Anthropic request failed'
  if (status === 401 || status === 403) {
    return new RequestError(503, 'AI provider credentials are invalid or not configured')
  }
  if (status === 429) {
    return new RequestError(429, 'AI provider rate limit reached. Please retry shortly.')
  }
  if (status >= 400 && status < 500) {
    return new RequestError(400, message)
  }
  return new RequestError(502, 'AI provider returned a temporary error')
}

function toSdkMessages(messages: AiMessageInput[]): Anthropic.Messages.MessageParam[] {
  return messages.map((m) => ({
    role: m.role,
    content: m.content as Anthropic.Messages.MessageParam['content'],
  }))
}

function toSdkTools(tools: AiChatParams['tools']): Anthropic.Messages.Tool[] | undefined {
  if (!tools || tools.length === 0) return undefined
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input_schema as Anthropic.Messages.Tool.InputSchema,
  }))
}

function normalizeBlocks(content: Anthropic.Messages.ContentBlock[]): AiContentBlock[] {
  const out: AiContentBlock[] = []
  for (const block of content) {
    if (block.type === 'text') {
      out.push({ type: 'text', text: block.text })
    } else if (block.type === 'thinking') {
      out.push({ type: 'thinking', thinking: block.thinking, signature: block.signature })
    } else if (block.type === 'redacted_thinking') {
      out.push({ type: 'redacted_thinking', data: block.data })
    } else if (block.type === 'tool_use') {
      out.push({
        type: 'tool_use',
        id: block.id,
        name: block.name,
        input: (block.input ?? {}) as Record<string, unknown>,
      })
    }
  }
  return out
}

function normalizeUsage(usage?: Anthropic.Messages.Usage | null): AiUsageTokens {
  return {
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
  }
}

function normalizeMessage(msg: Anthropic.Messages.Message, requestId: string | null): AiChatResponse {
  const blocks = normalizeBlocks(msg.content)
  return {
    model: msg.model,
    requestId: requestId ?? msg.id ?? null,
    stopReason: msg.stop_reason,
    content: blocks,
    text: extractTextFromBlocks(blocks),
    usage: normalizeUsage(msg.usage),
  }
}

export class AnthropicAiProvider implements AiProvider {
  readonly providerName = 'anthropic'
  readonly defaultModel: string
  readonly fallbackModel: string
  private readonly client: Anthropic

  constructor(opts: { apiKey?: string | undefined; defaultModel?: string | undefined; fallbackModel?: string | undefined }) {
    const apiKey = opts.apiKey?.trim()
    if (!apiKey) {
      throw new RequestError(503, 'AI engine is pending configuration (ANTHROPIC_API_KEY is not set)')
    }
    this.defaultModel = opts.defaultModel?.trim() || DEFAULT_ANTHROPIC_MODEL
    this.fallbackModel = opts.fallbackModel?.trim() || DEFAULT_FALLBACK_MODEL
    this.client = new Anthropic({ apiKey })
  }

  async chat(params: AiChatParams): Promise<AiChatResponse> {
    try {
      const model = params.model || this.defaultModel
      const response = await this.client.messages.create({
        model,
        max_tokens: params.maxTokens ?? 4096,
        ...(params.system ? { system: params.system } : {}),
        messages: toSdkMessages(params.messages),
        ...(params.tools?.length ? { tools: toSdkTools(params.tools) } : {}),
        ...(params.effort || params.outputSchema
          ? {
              output_config: {
                ...(params.effort ? { effort: params.effort } : {}),
                ...(params.outputSchema ? { format: { type: 'json_schema' as const, schema: params.outputSchema } } : {}),
              },
            }
          : {}),
      })
      return normalizeMessage(response, (response as { _request_id?: string | null })._request_id ?? null)
    } catch (err) {
      throw mapAnthropicError(err)
    }
  }

  async *stream(params: AiChatParams): AsyncIterable<AiStreamEvent> {
    try {
      const model = params.model || this.defaultModel
      const runner = this.client.messages.stream({
        model,
        max_tokens: params.maxTokens ?? 4096,
        ...(params.system ? { system: params.system } : {}),
        messages: toSdkMessages(params.messages),
        ...(params.tools?.length ? { tools: toSdkTools(params.tools) } : {}),
        ...(params.effort ? { output_config: { effort: params.effort } } : {}),
      })

      for await (const event of runner) {
        if (event.type === 'content_block_delta') {
          if (event.delta.type === 'text_delta') {
            yield { type: 'text_delta', text: event.delta.text }
          } else if (event.delta.type === 'thinking_delta') {
            yield { type: 'thinking_delta', thinking: event.delta.thinking }
          }
        } else if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
          yield {
            type: 'tool_use_start',
            id: event.content_block.id,
            name: event.content_block.name,
          }
        }
      }

      const finalMsg = await runner.finalMessage()
      yield {
        type: 'message_complete',
        response: normalizeMessage(finalMsg, runner.request_id ?? null),
      }
    } catch (err) {
      throw mapAnthropicError(err)
    }
  }

  async structured<T = unknown>(params: AiStructuredParams): Promise<AiStructuredResponse<T>> {
    try {
      const model = params.model || this.defaultModel
      const response = await this.client.messages.create({
        model,
        max_tokens: params.maxTokens ?? 4096,
        ...(params.system ? { system: params.system } : {}),
        messages: toSdkMessages(params.messages),
        output_config: {
          ...(params.effort ? { effort: params.effort } : {}),
          format: {
            type: 'json_schema',
            schema: params.schema,
          },
        },
      })
      const base = normalizeMessage(response, (response as { _request_id?: string | null })._request_id ?? null)
      let parsed: T | null = null
      if (base.text) {
        try {
          parsed = JSON.parse(base.text) as T
        } catch {
          parsed = null
        }
      }
      return { ...base, parsed }
    } catch (err) {
      throw mapAnthropicError(err)
    }
  }

  async countTokens(params: Omit<AiChatParams, 'effort' | 'maxTokens'>): Promise<{ inputTokens: number }> {
    try {
      const res = await this.client.messages.countTokens({
        model: params.model || this.defaultModel,
        ...(params.system ? { system: params.system } : {}),
        messages: toSdkMessages(params.messages),
        ...(params.tools?.length ? { tools: toSdkTools(params.tools) } : {}),
      })
      return { inputTokens: res.input_tokens }
    } catch (err) {
      throw mapAnthropicError(err)
    }
  }
}
