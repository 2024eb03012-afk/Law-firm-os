// Pure AI orchestration helpers: tool loop, refusal fallback, usage rollup,
// and SSE formatting. Keeps all business rules testable in Node without Deno.
import type {
  AiChatParams,
  AiChatResponse,
  AiContentBlock,
  AiEffort,
  AiMessageInput,
  AiProvider,
  AiPurpose,
  AiStructuredParams,
  AiStructuredResponse,
  AiToolDefinition,
  AiToolExecutor,
  AiUsageTokens,
} from './types.ts'

export function emptyUsage(): AiUsageTokens {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
}

export function addUsage(total: AiUsageTokens, delta: AiUsageTokens): AiUsageTokens {
  return {
    inputTokens: total.inputTokens + (delta.inputTokens || 0),
    outputTokens: total.outputTokens + (delta.outputTokens || 0),
    cacheReadTokens: total.cacheReadTokens + (delta.cacheReadTokens || 0),
    cacheWriteTokens: total.cacheWriteTokens + (delta.cacheWriteTokens || 0),
  }
}

export function extractTextFromBlocks(blocks: AiContentBlock[]): string {
  return blocks
    .filter((b): b is Extract<AiContentBlock, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim()
}

export function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

export function buildCaseSystemPrompt(
  purpose: AiPurpose,
  caseContextText?: string | null,
  ragContextText?: string | null,
): string {
  const base = [
    'You are the LawFirm OS assistant (consumer protection & lemon law).',
    'Operational rules:',
    '- Answer using ONLY the permitted case data, retrieved document excerpts, and tool outputs available in this session.',
    '- Distinguish record-backed facts (cite source tags like [S1], [S2] or document/event titles in parentheses) from assumptions or missing records.',
    '- Never state legal conclusions, never invent statutes, citations, dates, or VINs.',
    '- Never execute external sends or filings; any drafted email or legal document requires attorney review and approval.',
    'Formatting rules:',
    '- Present answers in clean, structured Markdown with clear section headings (##), compact Markdown tables for key details or chronological timelines, and short bulleted or numbered lists.',
    '- Keep formatting consistent and scannable; never emit stray underscore dividers or unformatted raw text blocks.',
  ]

  if (purpose === 'case_analysis') {
    base.push('Focus on structured factual analysis: overview, key facts, available vs. missing evidence, timeline, and operational next steps.')
  } else if (purpose === 'drafting') {
    base.push('Begin any drafted document with: "AI-GENERATED DRAFT — REQUIRES ATTORNEY REVIEW BEFORE ANY USE" and mark missing facts with [GAP: ...].')
  } else if (purpose === 'research') {
    base.push('Provide organized research notes grounded strictly in provided records and clearly flag items requiring attorney verification.')
  }

  if (caseContextText) {
    base.push('', 'PERMITTED CASE CONTEXT:', caseContextText)
  }
  if (ragContextText) {
    base.push('', 'RETRIEVED DOCUMENT EXCERPTS (cite as [S1], [S2], ...):', ragContextText)
  }
  return base.join('\n')
}

export type ToolLoopResult = {
  response: AiChatResponse
  totalUsage: AiUsageTokens
  fallbackModelUsed: string | null
  toolCalls: Array<{ name: string; input: Record<string, unknown>; isError: boolean }>
  steps: number
}

export async function runChatWithFallback(
  provider: AiProvider,
  params: AiChatParams,
  onEvent?: (event: string, data: unknown) => void | Promise<void>,
  streamMode = false,
): Promise<{ response: AiChatResponse; fallbackModelUsed: string | null }> {
  const attempt = async (modelOverride?: string): Promise<AiChatResponse> => {
    const callParams = modelOverride ? { ...params, model: modelOverride } : params
    if (!streamMode) {
      return await provider.chat(callParams)
    }
    let finalResponse: AiChatResponse | null = null
    for await (const ev of provider.stream(callParams)) {
      if (ev.type === 'text_delta') {
        await onEvent?.('delta', { text: ev.text })
      } else if (ev.type === 'thinking_delta') {
        await onEvent?.('thinking', { thinking: ev.thinking })
      } else if (ev.type === 'tool_use_start') {
        await onEvent?.('tool_use_start', { id: ev.id, name: ev.name })
      } else if (ev.type === 'message_complete') {
        finalResponse = ev.response
      }
    }
    if (!finalResponse) {
      throw new Error('AI stream ended without a final message')
    }
    return finalResponse
  }

  const primary = await attempt()
  if (primary.stopReason !== 'refusal') {
    return { response: primary, fallbackModelUsed: null }
  }

  const primaryModel = primary.model || provider.defaultModel
  const fallback = provider.fallbackModel
  if (!fallback || fallback === primaryModel) {
    return { response: primary, fallbackModelUsed: null }
  }

  await onEvent?.('refusal', {
    primaryModel,
    fallbackModel: fallback,
    message: 'Primary model refused request; retrying on fallback model.',
  })

  const retried = await attempt(fallback)
  return {
    response: {
      ...retried,
      usage: addUsage(primary.usage, retried.usage),
    },
    fallbackModelUsed: fallback,
  }
}

export async function runWithToolLoop(opts: {
  provider: AiProvider
  system?: string
  messages: AiMessageInput[]
  tools?: AiToolDefinition[]
  executeTool?: AiToolExecutor
  effort?: AiEffort
  maxTokens?: number
  maxSteps?: number
  stream?: boolean
  onEvent?: (event: string, data: unknown) => void | Promise<void>
}): Promise<ToolLoopResult> {
  const maxSteps = Math.max(1, Math.min(opts.maxSteps ?? 6, 12))
  const conversation: AiMessageInput[] = [...opts.messages]
  let totalUsage = emptyUsage()
  let fallbackModelUsed: string | null = null
  const toolCalls: Array<{ name: string; input: Record<string, unknown>; isError: boolean }> = []

  for (let step = 1; step <= maxSteps; step++) {
    const { response, fallbackModelUsed: fb } = await runChatWithFallback(
      opts.provider,
      {
        system: opts.system,
        messages: conversation,
        tools: opts.tools,
        effort: opts.effort,
        maxTokens: opts.maxTokens,
      },
      opts.onEvent,
      Boolean(opts.stream),
    )
    if (fb) fallbackModelUsed = fb
    totalUsage = addUsage(totalUsage, response.usage)

    const toolUses = response.content.filter(
      (b): b is Extract<AiContentBlock, { type: 'tool_use' }> => b.type === 'tool_use',
    )

    if (response.stopReason !== 'tool_use' || toolUses.length === 0 || !opts.executeTool) {
      return {
        response,
        totalUsage,
        fallbackModelUsed,
        toolCalls,
        steps: step,
      }
    }

    // Preserve assistant tool_use blocks (and thinking blocks if returned) for the next turn.
    conversation.push({ role: 'assistant', content: response.content })

    const results: AiContentBlock[] = []
    for (const call of toolUses) {
      await opts.onEvent?.('tool_call', { id: call.id, name: call.name, input: call.input })
      let out: { content: string; isError?: boolean }
      try {
        out = await opts.executeTool(call.name, call.input)
      } catch (err) {
        out = {
          content: err instanceof Error ? err.message : 'Tool execution failed',
          isError: true,
        }
      }
      toolCalls.push({ name: call.name, input: call.input, isError: Boolean(out.isError) })
      await opts.onEvent?.('tool_result', { id: call.id, name: call.name, isError: Boolean(out.isError) })
      results.push({
        type: 'tool_result',
        tool_use_id: call.id,
        content: out.content,
        is_error: Boolean(out.isError),
      })
    }

    conversation.push({ role: 'user', content: results })
  }

  throw new Error(`AI tool loop exceeded maximum of ${maxSteps} steps`)
}

export async function runStructuredWithFallback<T = unknown>(
  provider: AiProvider,
  params: AiStructuredParams,
): Promise<{ response: AiStructuredResponse<T>; fallbackModelUsed: string | null }> {
  const primary = await provider.structured<T>(params)
  if (primary.stopReason !== 'refusal') {
    return { response: primary, fallbackModelUsed: null }
  }
  const fallback = provider.fallbackModel
  if (!fallback || fallback === (primary.model || provider.defaultModel)) {
    return { response: primary, fallbackModelUsed: null }
  }
  const retried = await provider.structured<T>({ ...params, model: fallback })
  return {
    response: {
      ...retried,
      usage: addUsage(primary.usage, retried.usage),
    },
    fallbackModelUsed: fallback,
  }
}
