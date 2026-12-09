import test from 'node:test'
import assert from 'node:assert/strict'
import { AnthropicAiProvider } from './anthropic.ts'
import { GeminiAiProvider } from './gemini.ts'
import { resolveRequestedModel } from './models.ts'
import {
  buildCaseSystemPrompt,
  formatSseEvent,
  runChatWithFallback,
  runStructuredWithFallback,
  runWithToolLoop,
} from './provider.ts'
import { RequestError, parseAiChatRequest, parseOrigins } from './schema.ts'
import type {
  AiChatParams,
  AiChatResponse,
  AiProvider,
  AiStreamEvent,
  AiStructuredParams,
  AiStructuredResponse,
} from './types.ts'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const CASE_ID = '22222222-2222-4222-8222-222222222222'

function makeUsage(inputTokens = 100, outputTokens = 50) {
  return { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 }
}

test('parseAiChatRequest validates payloads and assigns default effort by purpose', () => {
  const chat = parseAiChatRequest({
    organizationId: ORG_ID,
    message: '  Summarize open tasks  ',
  })
  assert.equal(chat.purpose, 'chat')
  assert.equal(chat.effort, 'medium')
  assert.equal(chat.message, 'Summarize open tasks')
  assert.equal(chat.stream, false)

  const analysis = parseAiChatRequest({
    organizationId: ORG_ID,
    caseId: CASE_ID,
    purpose: 'case_analysis',
    message: 'Analyze case',
  })
  assert.equal(analysis.effort, 'high')
  assert.equal(analysis.caseId, CASE_ID)
})

test('parseAiChatRequest rejects invalid inputs and streamed structured outputs', () => {
  assert.throws(() => parseAiChatRequest({ organizationId: 'bad', message: 'hi' }), RequestError)
  assert.throws(() => parseAiChatRequest({ organizationId: ORG_ID, message: '   ' }), RequestError)
  assert.throws(
    () =>
      parseAiChatRequest({
        organizationId: ORG_ID,
        message: 'Extract JSON',
        stream: true,
        outputSchema: { type: 'object' },
      }),
    /cannot be streamed/i,
  )
})

test('parseOrigins filters non-http entries and keeps defaults when empty', () => {
  assert.deepEqual(parseOrigins(undefined), ['http://localhost:5199', 'http://localhost:5173'])
  assert.deepEqual(parseOrigins('https://app.knightlaw.com, javascript:alert(1)'), ['https://app.knightlaw.com'])
})

test('AnthropicAiProvider throws 503 pending configuration when API key is missing', () => {
  assert.throws(
    () => new AnthropicAiProvider({ apiKey: '' }),
    (err: unknown) => err instanceof RequestError && err.status === 503 && /pending configuration/i.test(err.message),
  )
})

test('runWithToolLoop executes tools, handles tool errors, and accumulates token usage', async () => {
  let turn = 0
  const mockProvider: AiProvider = {
    providerName: 'anthropic',
    defaultModel: 'claude-opus-5-5',
    fallbackModel: 'claude-sonnet-5-5',
    async chat(params: AiChatParams): Promise<AiChatResponse> {
      turn++
      if (turn === 1) {
        return {
          model: 'claude-opus-5-5',
          requestId: 'req_1',
          stopReason: 'tool_use',
          content: [
            { type: 'thinking', thinking: 'Need case summary first.' },
            { type: 'tool_use', id: 'tool_1', name: 'get_case_summary', input: { case_id: CASE_ID } },
          ],
          text: '',
          usage: makeUsage(200, 80),
        }
      }
      // Verify tool_result was passed back in the second turn
      const last = params.messages[params.messages.length - 1]
      assert.equal(last?.role, 'user')
      assert.ok(Array.isArray(last?.content))
      return {
        model: 'claude-opus-5-5',
        requestId: 'req_2',
        stopReason: 'end_turn',
        content: [{ type: 'text', text: 'Case KL-2026-0001 is in intake.' }],
        text: 'Case KL-2026-0001 is in intake.',
        usage: makeUsage(300, 40),
      }
    },
    async *stream(): AsyncIterable<AiStreamEvent> {
      throw new Error('not used')
    },
    async structured<T>(): Promise<AiStructuredResponse<T>> {
      throw new Error('not used')
    },
    async countTokens() {
      return { inputTokens: 100 }
    },
  }

  const result = await runWithToolLoop({
    provider: mockProvider,
    system: buildCaseSystemPrompt('chat', 'Case: KL-2026-0001'),
    messages: [{ role: 'user', content: 'What is the status?' }],
    executeTool: async (name) => {
      if (name === 'get_case_summary') {
        return { content: JSON.stringify({ case_number: 'KL-2026-0001', status: 'intake' }) }
      }
      throw new Error('unexpected')
    },
  })

  assert.equal(result.steps, 2)
  assert.equal(result.response.text, 'Case KL-2026-0001 is in intake.')
  assert.equal(result.totalUsage.inputTokens, 500)
  assert.equal(result.totalUsage.outputTokens, 120)
  assert.deepEqual(result.toolCalls, [{ name: 'get_case_summary', input: { case_id: CASE_ID }, isError: false }])
})

test('runChatWithFallback retries on fallbackModel after refusal and streams SSE events', async () => {
  const emitted: Array<{ event: string; data: unknown }> = []
  let calls = 0

  const mockProvider: AiProvider = {
    providerName: 'anthropic',
    defaultModel: 'claude-opus-5-5',
    fallbackModel: 'claude-sonnet-5-5',
    async chat(): Promise<AiChatResponse> {
      throw new Error('not used')
    },
    async *stream(params: AiChatParams): AsyncIterable<AiStreamEvent> {
      calls++
      if (calls === 1) {
        assert.equal(params.model, undefined)
        yield { type: 'message_complete', response: {
          model: 'claude-opus-5-5',
          requestId: 'req_refusal',
          stopReason: 'refusal',
          content: [],
          text: '',
          usage: makeUsage(150, 10),
        } }
        return
      }
      assert.equal(params.model, 'claude-sonnet-5-5')
      yield { type: 'thinking_delta', thinking: 'Checking records...' }
      yield { type: 'text_delta', text: 'Fallback answer.' }
      yield { type: 'message_complete', response: {
        model: 'claude-sonnet-5-5',
        requestId: 'req_ok',
        stopReason: 'end_turn',
        content: [{ type: 'text', text: 'Fallback answer.' }],
        text: 'Fallback answer.',
        usage: makeUsage(160, 25),
      } }
    },
    async structured<T>(): Promise<AiStructuredResponse<T>> {
      throw new Error('not used')
    },
    async countTokens() {
      return { inputTokens: 50 }
    },
  }

  const out = await runChatWithFallback(
    mockProvider,
    { messages: [{ role: 'user', content: 'Check case' }] },
    (event, data) => {
      emitted.push({ event, data })
    },
    true,
  )

  assert.equal(out.fallbackModelUsed, 'claude-sonnet-5-5')
  assert.equal(out.response.text, 'Fallback answer.')
  assert.equal(out.response.usage.inputTokens, 310)
  assert.equal(out.response.usage.outputTokens, 35)
  assert.ok(emitted.some((e) => e.event === 'refusal'))
  assert.ok(emitted.some((e) => e.event === 'delta'))
  assert.match(formatSseEvent('delta', { text: 'hi' }), /^event: delta\ndata: \{"text":"hi"\}\n\n$/)
})

test('runStructuredWithFallback handles structured JSON output and refusal fallback', async () => {
  let attempt = 0
  const mockProvider: AiProvider = {
    providerName: 'anthropic',
    defaultModel: 'claude-opus-5-5',
    fallbackModel: 'claude-sonnet-5-5',
    async chat(): Promise<AiChatResponse> {
      throw new Error('not used')
    },
    async *stream(): AsyncIterable<AiStreamEvent> {
      throw new Error('not used')
    },
    async structured<T>(params: AiStructuredParams): Promise<AiStructuredResponse<T>> {
      attempt++
      if (attempt === 1) {
        return {
          model: 'claude-opus-5-5',
          requestId: 'req_s1',
          stopReason: 'refusal',
          content: [],
          text: '',
          parsed: null,
          usage: makeUsage(90, 5),
        }
      }
      assert.equal(params.model, 'claude-sonnet-5-5')
      return {
        model: 'claude-sonnet-5-5',
        requestId: 'req_s2',
        stopReason: 'end_turn',
        content: [{ type: 'text', text: '{"ok":true}' }],
        text: '{"ok":true}',
        parsed: { ok: true } as T,
        usage: makeUsage(95, 20),
      }
    },
    async countTokens() {
      return { inputTokens: 40 }
    },
  }

  const res = await runStructuredWithFallback<{ ok: boolean }>(mockProvider, {
    messages: [{ role: 'user', content: 'Return JSON' }],
    schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
  })
  assert.equal(res.fallbackModelUsed, 'claude-sonnet-5-5')
  assert.deepEqual(res.response.parsed, { ok: true })
  assert.equal(res.response.usage.inputTokens, 185)
})

test('GeminiAiProvider throws 503 pending configuration when API key is missing', () => {
  assert.throws(
    () => new GeminiAiProvider({ apiKey: '' }),
    (err: unknown) => err instanceof RequestError && err.status === 503 && /pending configuration/i.test(err.message),
  )
})

test('resolveRequestedModel routes Claude and Gemini and rejects GPT Astra 6 / unknown models', () => {
  assert.equal(resolveRequestedModel(undefined).id, 'claude-opus-5-5')
  assert.equal(resolveRequestedModel('claude-opus-5-5').provider, 'anthropic')
  assert.equal(resolveRequestedModel('gemini-3-flash-preview').provider, 'gemini')

  assert.throws(
    () => resolveRequestedModel('gpt-astra-6'),
    (err: unknown) => err instanceof RequestError && err.status === 503 && /coming soon/i.test(err.message),
  )
  assert.throws(
    () => resolveRequestedModel('unknown-model-xyz'),
    (err: unknown) => err instanceof RequestError && err.status === 400 && /Unsupported AI model/i.test(err.message),
  )

  const reqWithGemini = parseAiChatRequest({
    organizationId: ORG_ID,
    model: 'gemini-3-flash-preview',
    message: 'Analyze timeline',
  })
  assert.equal(reqWithGemini.model, 'gemini-3-flash-preview')
})
