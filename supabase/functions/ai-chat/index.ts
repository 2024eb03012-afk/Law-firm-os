// ai-chat: Claude engine Edge Function (streaming SSE, tool loop, structured JSON,
// conversation persistence, refusal handling, and automatic ai_runs/ai_usage logging).
//
// Security model:
// - Gateway JWT verification is off (--no-verify-jwt); the caller's JWT is
//   verified here via auth.getUser().
// - Conversation creation, user message writes, case context reads, and all
//   tool queries run through the caller's Supabase client so RLS applies.
// - External MCP tools (Phase 7) run through _shared/mcp/brain.ts, which
//   enforces approval, permissions, rate limits and audit logging.
// - Service role (admin) is used only for server-owned writes: ai_runs and
//   assistant ai_messages (blocked to end users by RLS/triggers).
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import postgres from 'postgres'
import { AnthropicAiProvider, DEFAULT_ANTHROPIC_MODEL } from '../_shared/ai/anthropic.ts'
import { GeminiAiProvider, DEFAULT_GEMINI_MODEL } from '../_shared/ai/gemini.ts'
import { resolveRequestedModel } from '../_shared/ai/models.ts'
import { createSupabaseGteEmbedder } from '../_shared/ai/embed.ts'
import {
  buildCaseSystemPrompt,
  formatSseEvent,
  runStructuredWithFallback,
  runWithToolLoop,
} from '../_shared/ai/provider.ts'
import { formatRagContext, retrieveRagCitations, type RagCitation } from '../_shared/ai/rag.ts'
import { RequestError, parseAiChatRequest, parseOrigins } from '../_shared/ai/schema.ts'
import { CASE_TOOLS, createCallerCaseToolExecutor } from '../_shared/ai/tools.ts'
import type { AiMessageInput, AiToolDefinition, AiToolExecutor } from '../_shared/ai/types.ts'
import { loadBrainMcpTools, type BrainMcpTools } from '../_shared/mcp/brain.ts'

// External MCP tools (Phase 7) need a direct database connection: their
// settings, rate limits and Vault tokens are read server-side.
const mcpDbUrl = Deno.env.get('SUPABASE_DB_URL')
const mcpSql = mcpDbUrl ? postgres(mcpDbUrl, { prepare: false, max: 2, idle_timeout: 20, connect_timeout: 10 }) : null

const allowedOrigins = parseOrigins(
  Deno.env.get('AI_ALLOWED_ORIGINS') ?? Deno.env.get('INVITE_REDIRECT_ORIGINS'),
)

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  })
}

function key(jsonEnv: string, legacyEnv: string): string | undefined {
  const raw = Deno.env.get(jsonEnv)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>
      if (parsed.default) return parsed.default
    } catch {
      // fall through to the legacy variable
    }
  }
  return Deno.env.get(legacyEnv) ?? undefined
}

async function loadPermittedCaseText(
  callerClient: SupabaseClient,
  organizationId: string,
  caseId: string,
): Promise<string> {
  const { data: caseRow, error } = await callerClient
    .from('case_list')
    .select('id, case_number, title, case_type, status, priority, jurisdiction, intake_date, client_name, attorney_name, vehicle, vin')
    .eq('organization_id', organizationId)
    .eq('id', caseId)
    .maybeSingle()

  if (error) throw new RequestError(403, 'Could not access the requested case')
  if (!caseRow) throw new RequestError(404, 'Case not found or you do not have access to it')

  const { data: fullCase } = await callerClient
    .from('cases')
    .select('description')
    .eq('id', caseId)
    .maybeSingle()

  const lines = [
    `Case ID: ${caseRow.id}`,
    `Case Number: ${caseRow.case_number}`,
    caseRow.title ? `Title: ${caseRow.title}` : null,
    `Type: ${caseRow.case_type} | Status: ${caseRow.status} | Priority: ${caseRow.priority}`,
    caseRow.jurisdiction ? `Jurisdiction: ${caseRow.jurisdiction}` : null,
    caseRow.intake_date ? `Intake Date: ${caseRow.intake_date}` : null,
    `Client: ${caseRow.client_name ?? '—'}`,
    `Lead Attorney: ${caseRow.attorney_name ?? 'Unassigned'}`,
    caseRow.vehicle ? `Vehicle: ${caseRow.vehicle}${caseRow.vin ? ` (VIN: ${caseRow.vin})` : ''}` : null,
    fullCase?.description ? `Description: ${fullCase.description}` : null,
  ].filter((l): l is string => Boolean(l))

  return lines.join('\n')
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(request) })
  if (request.method !== 'POST') return json(request, 405, { error: 'Method not allowed' })

  try {
    const url = Deno.env.get('SUPABASE_URL')
    const publishable = key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
    const secret = key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
    if (!url || !publishable || !secret) {
      throw new RequestError(500, 'AI service environment is incomplete')
    }

    const authHeader = request.headers.get('Authorization') ?? ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    if (!token) throw new RequestError(401, 'Sign in to use the AI assistant')

    const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
    const callerClient = createClient(url, publishable, {
      ...options,
      global: { headers: { Authorization: `Bearer ${token}` } },
    })
    const { data: userData, error: userError } = await callerClient.auth.getUser(token)
    if (userError || !userData?.user) throw new RequestError(401, 'Your session has expired. Sign in again.')
    const userId = userData.user.id

    let body: unknown
    try {
      body = await request.json()
    } catch {
      throw new RequestError(400, 'Request body must be JSON')
    }
    const req = parseAiChatRequest(body)
    const modelSpec = resolveRequestedModel(req.model)

    // Initialize the requested provider early so missing API keys fail cleanly before writing turns.
    const provider =
      modelSpec.provider === 'gemini'
        ? new GeminiAiProvider({
            apiKey: Deno.env.get('GEMINI_API_KEY') ?? Deno.env.get('GOOGLE_API_KEY'),
            defaultModel: Deno.env.get('GEMINI_MODEL') || modelSpec.id || DEFAULT_GEMINI_MODEL,
            fallbackModel: modelSpec.fallbackModel ?? undefined,
          })
        : new AnthropicAiProvider({
            apiKey: Deno.env.get('ANTHROPIC_API_KEY'),
            defaultModel: Deno.env.get('ANTHROPIC_MODEL') || modelSpec.id || DEFAULT_ANTHROPIC_MODEL,
            fallbackModel: Deno.env.get('ANTHROPIC_FALLBACK_MODEL') || modelSpec.fallbackModel || undefined,
          })

    // Verify caller has an active membership in the requested organization.
    const { data: membership } = await callerClient
      .from('organization_members')
      .select('role, status')
      .eq('organization_id', req.organizationId)
      .eq('user_id', userId)
      .maybeSingle()
    if (!membership || membership.status !== 'active') {
      throw new RequestError(403, 'Active organization membership is required')
    }

    const caseText = req.caseId ? await loadPermittedCaseText(callerClient, req.organizationId, req.caseId) : null
    const embedder = createSupabaseGteEmbedder()
    let citations: RagCitation[] = []
    if (req.enableRag && embedder) {
      try {
        citations = await retrieveRagCitations({
          callerClient,
          embedder,
          query: req.message,
          organizationId: req.organizationId,
          caseId: req.caseId ?? null,
          matchCount: 6,
        })
      } catch {
        citations = []
      }
    }
    const systemPrompt = buildCaseSystemPrompt(req.purpose, caseText, formatRagContext(citations))

    // Resolve or create conversation as the caller (RLS checks ai.use + case access).
    let conversationId = req.conversationId ?? null
    if (conversationId) {
      const { data: existingConv, error: convErr } = await callerClient
        .from('ai_conversations')
        .select('id, case_id')
        .eq('id', conversationId)
        .eq('organization_id', req.organizationId)
        .maybeSingle()
      if (convErr || !existingConv) {
        throw new RequestError(404, 'Conversation not found or inaccessible')
      }
      // a conversation stays on the matter it started on
      if ((existingConv.case_id ?? null) !== (req.caseId ?? null)) {
        throw new RequestError(400, 'This conversation belongs to a different matter. Start a new conversation.')
      }
    } else {
      const { data: createdConv, error: createErr } = await callerClient
        .from('ai_conversations')
        .insert({
          organization_id: req.organizationId,
          user_id: userId,
          case_id: req.caseId ?? null,
          purpose: req.purpose,
          title: req.message.slice(0, 80),
          model: provider.defaultModel,
        })
        .select('id')
        .single()
      if (createErr || !createdConv) {
        throw new RequestError(403, createErr?.message || 'You do not have permission to start an AI conversation')
      }
      conversationId = createdConv.id
    }

    // Load the 20 most recent turns (as the caller) before inserting the new prompt.
    const { data: priorRows } = await callerClient
      .from('ai_messages')
      .select('role, text_content')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(20)

    const historyMessages: AiMessageInput[] = (priorRows ?? [])
      .slice()
      .reverse()
      .filter((r) => (r.role === 'user' || r.role === 'assistant') && r.text_content)
      .map((r) => ({
        role: r.role as 'user' | 'assistant',
        content: String(r.text_content),
      }))
    // the window may start mid-exchange; the API expects the first turn to be the user's
    while (historyMessages[0]?.role === 'assistant') historyMessages.shift()
    historyMessages.push({ role: 'user', content: req.message })

    // Persist user message through the caller's client (enforces guard_message_change).
    const { error: userMsgErr } = await callerClient.from('ai_messages').insert({
      organization_id: req.organizationId,
      conversation_id: conversationId,
      role: 'user',
      content: [{ type: 'text', text: req.message }],
      text_content: req.message,
    })
    if (userMsgErr) {
      throw new RequestError(403, userMsgErr.message || 'Could not save user message')
    }

    const admin = createClient(url, secret, options)
    const startedAt = Date.now()

    const { data: runRow, error: runErr } = await admin
      .from('ai_runs')
      .insert({
        organization_id: req.organizationId,
        user_id: userId,
        conversation_id: conversationId,
        case_id: req.caseId ?? null,
        purpose: req.purpose,
        provider: provider.providerName,
        model: provider.defaultModel,
        status: 'running',
      })
      .select('id')
      .single()
    if (runErr || !runRow) {
      throw new RequestError(500, 'Could not initialize AI run tracking')
    }
    const runId = runRow.id

    const finalizeRun = async (fields: {
      status: 'succeeded' | 'failed' | 'refused'
      model: string
      inputTokens: number
      outputTokens: number
      cacheReadTokens: number
      cacheWriteTokens: number
      stopReason?: string | null
      fallbackModel?: string | null
      requestId?: string | null
      error?: string | null
    }) => {
      await admin
        .from('ai_runs')
        .update({
          status: fields.status,
          model: fields.model,
          input_tokens: fields.inputTokens,
          output_tokens: fields.outputTokens,
          cache_read_tokens: fields.cacheReadTokens,
          cache_write_tokens: fields.cacheWriteTokens,
          latency_ms: Math.max(0, Date.now() - startedAt),
          stop_reason: fields.stopReason ?? null,
          fallback_model: fields.fallbackModel ?? null,
          request_id: fields.requestId ?? null,
          error: fields.error ?? null,
          finished_at: new Date().toISOString(),
        })
        .eq('id', runId)
    }

    const persistAssistantTurn = async (opts: {
      text: string
      content: unknown
      model: string
      stopReason: string | null
    }): Promise<string | null> => {
      const { data: msgRow } = await admin
        .from('ai_messages')
        .insert({
          organization_id: req.organizationId,
          conversation_id: conversationId,
          role: 'assistant',
          content: opts.content,
          text_content: opts.text,
          model: opts.model,
          run_id: runId,
          stop_reason: opts.stopReason,
          citations,
        })
        .select('id')
        .maybeSingle()
      await admin
        .from('ai_conversations')
        .update({ last_message_at: new Date().toISOString(), model: opts.model })
        .eq('id', conversationId)
      return (msgRow as { id?: string } | null)?.id ?? null
    }

    // Structured JSON mode (non-streaming)
    if (req.outputSchema) {
      try {
        const { response, fallbackModelUsed } = await runStructuredWithFallback(provider, {
          system: systemPrompt,
          messages: historyMessages,
          effort: req.effort,
          maxTokens: req.maxTokens,
          schema: req.outputSchema,
        })
        const refused = response.stopReason === 'refusal'
        const status = refused ? 'refused' : 'succeeded'
        const safeText = refused
          ? 'The model declined to fulfill this request under safety policies.'
          : response.text

        const messageId = await persistAssistantTurn({
          text: safeText,
          content: response.content,
          model: response.model,
          stopReason: response.stopReason,
        })
        await finalizeRun({
          status,
          model: response.model,
          inputTokens: response.usage.inputTokens,
          outputTokens: response.usage.outputTokens,
          cacheReadTokens: response.usage.cacheReadTokens,
          cacheWriteTokens: response.usage.cacheWriteTokens,
          stopReason: response.stopReason,
          fallbackModel: fallbackModelUsed,
          requestId: response.requestId,
          error: refused ? 'Model refused request' : null,
        })

        return json(request, 200, {
          ok: !refused,
          conversationId,
          messageId,
          runId,
          model: response.model,
          fallbackModel: fallbackModelUsed,
          stopReason: response.stopReason,
          text: safeText,
          parsed: refused ? null : response.parsed,
          citations: refused ? [] : citations,
          usage: response.usage,
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Structured AI request failed'
        await finalizeRun({
          status: 'failed',
          model: provider.defaultModel,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          error: msg,
        })
        throw err
      }
    }

    // Case tools need a matter; approved external MCP tools are offered
    // whenever tools are enabled and an administrator has turned some on.
    const caseTools = req.enableTools && req.caseId ? CASE_TOOLS : []
    const caseExecutor = caseTools.length ? createCallerCaseToolExecutor(callerClient, req.organizationId, req.caseId, embedder) : null
    let external: BrainMcpTools | null = null
    if (req.enableTools && mcpSql) {
      try {
        external = await loadBrainMcpTools(mcpSql, userId, req.organizationId)
      } catch (err) {
        console.error('external MCP tools unavailable', err instanceof Error ? err.message : err)
      }
    }
    const externalNames = new Set(external?.definitions.map((d) => d.name) ?? [])
    const allTools: AiToolDefinition[] = [...caseTools, ...(external?.definitions ?? [])]
    const tools = allTools.length ? allTools : undefined
    const executeTool: AiToolExecutor | undefined = tools
      ? async (name, input) => {
        if (external && externalNames.has(name)) return await external.execute(name, input)
        if (caseExecutor) return await caseExecutor(name, input)
        return { content: `Tool ${name} is not available.`, isError: true }
      }
      : undefined
    const closeExternal = async () => { if (external) await external.close().catch(() => {}) }

    // Streaming SSE mode
    if (req.stream) {
      const encoder = new TextEncoder()
      const sse = new ReadableStream({
        async start(controller) {
          const emit = (event: string, data: unknown) => {
            controller.enqueue(encoder.encode(formatSseEvent(event, data)))
          }
          try {
            emit('run_started', { runId, conversationId, model: provider.defaultModel, citations })
            const loop = await runWithToolLoop({
              provider,
              system: systemPrompt,
              messages: historyMessages,
              tools,
              executeTool,
              effort: req.effort,
              maxTokens: req.maxTokens,
              stream: true,
              onEvent: (event, data) => emit(event, data),
            })

            const refused = loop.response.stopReason === 'refusal'
            const safeText = refused
              ? 'The model declined to fulfill this request under safety policies.'
              : loop.response.text

            const messageId = await persistAssistantTurn({
              text: safeText,
              content: loop.response.content,
              model: loop.response.model,
              stopReason: loop.response.stopReason,
            })
            await finalizeRun({
              status: refused ? 'refused' : 'succeeded',
              model: loop.response.model,
              inputTokens: loop.totalUsage.inputTokens,
              outputTokens: loop.totalUsage.outputTokens,
              cacheReadTokens: loop.totalUsage.cacheReadTokens,
              cacheWriteTokens: loop.totalUsage.cacheWriteTokens,
              stopReason: loop.response.stopReason,
              fallbackModel: loop.fallbackModelUsed,
              requestId: loop.response.requestId,
              error: refused ? 'Model refused request' : null,
            })

            emit('done', {
              runId,
              conversationId,
              messageId,
              model: loop.response.model,
              fallbackModel: loop.fallbackModelUsed,
              stopReason: loop.response.stopReason,
              text: safeText,
              citations: refused ? [] : citations,
              usage: loop.totalUsage,
              toolCalls: loop.toolCalls,
            })
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Streaming AI request failed'
            await finalizeRun({
              status: 'failed',
              model: provider.defaultModel,
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              error: msg,
            })
            emit('error', { error: msg, runId, conversationId })
          } finally {
            await closeExternal()
            controller.close()
          }
        },
      })

      return new Response(sse, {
        status: 200,
        headers: {
          ...corsHeaders(request),
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        },
      })
    }

    // Standard JSON chat mode
    try {
      const loop = await runWithToolLoop({
        provider,
        system: systemPrompt,
        messages: historyMessages,
        tools,
        executeTool,
        effort: req.effort,
        maxTokens: req.maxTokens,
        stream: false,
      })
      const refused = loop.response.stopReason === 'refusal'
      const safeText = refused
        ? 'The model declined to fulfill this request under safety policies.'
        : loop.response.text

      const messageId = await persistAssistantTurn({
        text: safeText,
        content: loop.response.content,
        model: loop.response.model,
        stopReason: loop.response.stopReason,
      })
      await finalizeRun({
        status: refused ? 'refused' : 'succeeded',
        model: loop.response.model,
        inputTokens: loop.totalUsage.inputTokens,
        outputTokens: loop.totalUsage.outputTokens,
        cacheReadTokens: loop.totalUsage.cacheReadTokens,
        cacheWriteTokens: loop.totalUsage.cacheWriteTokens,
        stopReason: loop.response.stopReason,
        fallbackModel: loop.fallbackModelUsed,
        requestId: loop.response.requestId,
        error: refused ? 'Model refused request' : null,
      })

      return json(request, 200, {
        ok: !refused,
        conversationId,
        messageId,
        runId,
        model: loop.response.model,
        fallbackModel: loop.fallbackModelUsed,
        stopReason: loop.response.stopReason,
        text: safeText,
        citations: refused ? [] : citations,
        usage: loop.totalUsage,
        toolCalls: loop.toolCalls,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI request failed'
      await finalizeRun({
        status: 'failed',
        model: provider.defaultModel,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        error: msg,
      })
      throw err
    } finally {
      await closeExternal()
    }
  } catch (err) {
    if (err instanceof RequestError) return json(request, err.status, { error: err.message })
    console.error('ai-chat failed', err instanceof Error ? err.message : 'unknown error')
    return json(request, 500, { error: 'The AI request could not be processed' })
  }
})
