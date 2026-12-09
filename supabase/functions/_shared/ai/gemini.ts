// Google Gemini implementation of AiProvider using the official @google/genai SDK.
import { GoogleGenAI, ThinkingLevel, type Content, type FunctionDeclaration, type Part } from '@google/genai'
import { extractTextFromBlocks } from './provider.ts'
import { RequestError } from './schema.ts'
import type {
  AiChatParams,
  AiChatResponse,
  AiContentBlock,
  AiEffort,
  AiMessageInput,
  AiProvider,
  AiStopReason,
  AiStreamEvent,
  AiStructuredParams,
  AiStructuredResponse,
  AiUsageTokens,
} from './types.ts'

export const DEFAULT_GEMINI_MODEL = 'gemini-3-flash-preview'
export const DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-2.5-flash'

function mapGeminiError(err: unknown): RequestError {
  if (err instanceof RequestError) return err
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 502
  const message = err instanceof Error ? err.message : 'Gemini request failed'
  if (status === 401 || status === 403) {
    return new RequestError(503, 'Gemini API credentials are invalid or rejected')
  }
  if (status === 429) {
    return new RequestError(429, 'Gemini API rate limit reached. Please retry shortly.')
  }
  if (status >= 400 && status < 500) {
    return new RequestError(400, message)
  }
  return new RequestError(502, 'Gemini API returned a temporary error')
}

function mapEffortToThinkingLevel(effort: AiEffort | undefined): ThinkingLevel | undefined {
  if (!effort) return undefined
  if (effort === 'low') return ThinkingLevel.LOW
  if (effort === 'medium') return ThinkingLevel.MEDIUM
  return ThinkingLevel.HIGH
}

function toGeminiContents(messages: AiMessageInput[]): Content[] {
  const toolNamesById = new Map<string, string>()
  const out: Content[] = []

  for (const msg of messages) {
    if (typeof msg.content === 'string') {
      out.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }],
      })
      continue
    }

    const parts: Part[] = []
    for (const block of msg.content) {
      if (block.type === 'text' && block.text) {
        parts.push({ text: block.text })
      } else if (block.type === 'tool_use') {
        toolNamesById.set(block.id, block.name)
        parts.push({
          functionCall: {
            id: block.id,
            name: block.name,
            args: block.input,
          },
          ...(block.thoughtSignature ? { thoughtSignature: block.thoughtSignature } : {}),
        })
      } else if (block.type === 'tool_result') {
        const fnName = toolNamesById.get(block.tool_use_id) ?? 'tool'
        let parsedResult: Record<string, unknown>
        if (block.is_error) {
          parsedResult = { error: block.content }
        } else {
          try {
            const val = JSON.parse(block.content)
            parsedResult = val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : { result: val }
          } catch {
            parsedResult = { result: block.content }
          }
        }
        parts.push({
          functionResponse: {
            id: block.tool_use_id,
            name: fnName,
            response: parsedResult,
          },
        })
      }
    }

    if (parts.length > 0) {
      out.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts,
      })
    }
  }
  return out
}

function toGeminiTools(tools: AiChatParams['tools']): Array<{ functionDeclarations: FunctionDeclaration[] }> | undefined {
  if (!tools || tools.length === 0) return undefined
  return [
    {
      functionDeclarations: tools.map((t) => ({
        name: t.name,
        description: t.description,
        parametersJsonSchema: t.input_schema,
      })),
    },
  ]
}

function mapFinishReason(reason: string | undefined, hasToolUses: boolean): AiStopReason | null {
  if (hasToolUses) return 'tool_use'
  if (!reason) return 'end_turn'
  if (reason === 'STOP') return 'end_turn'
  if (reason === 'MAX_TOKENS') return 'max_tokens'
  if (reason === 'SAFETY' || reason === 'RECITATION' || reason === 'BLOCKLIST' || reason === 'PROHIBITED_CONTENT' || reason === 'SPII') {
    return 'refusal'
  }
  return reason.toLowerCase()
}

function extractUsage(usage?: {
  promptTokenCount?: number
  candidatesTokenCount?: number
  thoughtsTokenCount?: number
  cachedContentTokenCount?: number
} | null): AiUsageTokens {
  return {
    inputTokens: usage?.promptTokenCount ?? 0,
    outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
    cacheReadTokens: usage?.cachedContentTokenCount ?? 0,
    cacheWriteTokens: 0,
  }
}

function normalizePartsToBlocks(parts: Part[]): { blocks: AiContentBlock[]; hasToolUses: boolean } {
  const blocks: AiContentBlock[] = []
  let hasToolUses = false
  let textBuf = ''

  const flushText = () => {
    if (textBuf) {
      blocks.push({ type: 'text', text: textBuf })
      textBuf = ''
    }
  }

  for (const part of parts) {
    if (part.thought && typeof part.text === 'string' && part.text) {
      flushText()
      blocks.push({
        type: 'thinking',
        thinking: part.text,
        ...(part.thoughtSignature ? { signature: part.thoughtSignature } : {}),
      })
    } else if (typeof part.text === 'string' && part.text) {
      textBuf += part.text
    } else if (part.functionCall?.name) {
      flushText()
      hasToolUses = true
      const callId = part.functionCall.id || `call_${blocks.length + 1}_${part.functionCall.name}`
      blocks.push({
        type: 'tool_use',
        id: callId,
        name: part.functionCall.name,
        input: (part.functionCall.args ?? {}) as Record<string, unknown>,
        ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
      })
    }
  }
  flushText()
  return { blocks, hasToolUses }
}

export class GeminiAiProvider implements AiProvider {
  readonly providerName = 'gemini'
  readonly defaultModel: string
  readonly fallbackModel: string
  private readonly client: GoogleGenAI

  constructor(opts: { apiKey?: string | undefined; defaultModel?: string | undefined; fallbackModel?: string | undefined }) {
    const apiKey = opts.apiKey?.trim()
    if (!apiKey) {
      throw new RequestError(503, 'Gemini engine is pending configuration (GEMINI_API_KEY is not set)')
    }
    this.defaultModel = opts.defaultModel?.trim() || DEFAULT_GEMINI_MODEL
    this.fallbackModel = opts.fallbackModel?.trim() || DEFAULT_GEMINI_FALLBACK_MODEL
    this.client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' })
  }

  private buildConfig(model: string, params: AiChatParams & { schema?: Record<string, unknown> }) {
    const thinkingLevel = model.startsWith('gemini-3') ? mapEffortToThinkingLevel(params.effort) : undefined
    const tools = toGeminiTools(params.tools)
    return {
      ...(params.system ? { systemInstruction: params.system } : {}),
      ...(params.maxTokens ? { maxOutputTokens: params.maxTokens } : {}),
      ...(tools ? { tools } : {}),
      ...(thinkingLevel ? { thinkingConfig: { includeThoughts: false, thinkingLevel } } : {}),
      ...(params.schema || params.outputSchema
        ? {
            responseMimeType: 'application/json',
            responseJsonSchema: params.schema ?? params.outputSchema,
          }
        : {}),
    }
  }

  async chat(params: AiChatParams): Promise<AiChatResponse> {
    try {
      const model = params.model || this.defaultModel
      const res = await this.client.models.generateContent({
        model,
        contents: toGeminiContents(params.messages),
        config: this.buildConfig(model, params),
      })
      const cand = res.candidates?.[0]
      const { blocks, hasToolUses } = normalizePartsToBlocks(cand?.content?.parts ?? [])
      return {
        model: res.modelVersion || model,
        requestId: res.responseId ?? null,
        stopReason: mapFinishReason(cand?.finishReason, hasToolUses),
        content: blocks,
        text: extractTextFromBlocks(blocks),
        usage: extractUsage(res.usageMetadata),
      }
    } catch (err) {
      throw mapGeminiError(err)
    }
  }

  async *stream(params: AiChatParams): AsyncIterable<AiStreamEvent> {
    try {
      const model = params.model || this.defaultModel
      const responseStream = await this.client.models.generateContentStream({
        model,
        contents: toGeminiContents(params.messages),
        config: this.buildConfig(model, params),
      })

      const allParts: Part[] = []
      let resolvedModel = model
      let requestId: string | null = null
      let finishReason: string | undefined
      let usageMeta: Parameters<typeof extractUsage>[0] = null

      for await (const chunk of responseStream) {
        if (chunk.modelVersion) resolvedModel = chunk.modelVersion
        if (chunk.responseId) requestId = chunk.responseId
        if (chunk.usageMetadata) usageMeta = chunk.usageMetadata

        const cand = chunk.candidates?.[0]
        if (cand?.finishReason) finishReason = cand.finishReason
        const parts = cand?.content?.parts ?? []
        for (const part of parts) {
          allParts.push(part)
          if (part.thought && typeof part.text === 'string' && part.text) {
            yield { type: 'thinking_delta', thinking: part.text }
          } else if (typeof part.text === 'string' && part.text) {
            yield { type: 'text_delta', text: part.text }
          } else if (part.functionCall?.name) {
            yield {
              type: 'tool_use_start',
              id: part.functionCall.id || `call_${allParts.length}_${part.functionCall.name}`,
              name: part.functionCall.name,
            }
          }
        }
      }

      const { blocks, hasToolUses } = normalizePartsToBlocks(allParts)
      yield {
        type: 'message_complete',
        response: {
          model: resolvedModel,
          requestId,
          stopReason: mapFinishReason(finishReason, hasToolUses),
          content: blocks,
          text: extractTextFromBlocks(blocks),
          usage: extractUsage(usageMeta),
        },
      }
    } catch (err) {
      throw mapGeminiError(err)
    }
  }

  async structured<T = unknown>(params: AiStructuredParams): Promise<AiStructuredResponse<T>> {
    const base = await this.chat({ ...params, outputSchema: params.schema })
    let parsed: T | null = null
    if (base.text) {
      try {
        parsed = JSON.parse(base.text) as T
      } catch {
        parsed = null
      }
    }
    return { ...base, parsed }
  }

  async countTokens(params: Omit<AiChatParams, 'effort' | 'maxTokens'>): Promise<{ inputTokens: number }> {
    try {
      const model = params.model || this.defaultModel
      const res = await this.client.models.countTokens({
        model,
        contents: toGeminiContents(params.messages),
      })
      return { inputTokens: res.totalTokens ?? 0 }
    } catch (err) {
      throw mapGeminiError(err)
    }
  }
}
