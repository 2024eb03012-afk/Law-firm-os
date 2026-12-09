// Agent runner: advances one claimed execution as far as its time budget
// allows, checkpointing after every model turn.
//
// Durability model:
// - The execution row is the job. The worker claims it with a lease; a crash
//   lets the lease expire and the next pass picks it up again (counted as a
//   failed attempt).
// - State (frozen config + conversation) is saved after each turn, so a run
//   resumes where it stopped instead of starting over.
// - Tools are read-only. The only writes (drafts, approvals, extraction) happen
//   in finalize, in the same transaction that marks the run finished, so a
//   retry can never create a second draft.
import { addUsage, emptyUsage, runChatWithFallback } from '../ai/provider.ts'
import { RequestError } from '../ai/schema.ts'
import type { Embedder } from '../ai/embed.ts'
import type { AiContentBlock, AiProvider } from '../ai/types.ts'
import { AGENT_DEFINITIONS, AGENT_GROUND_RULES, formatZodError, toOutputSchema, type AgentDefinition } from './definitions.ts'
import { createAgentToolExecutor, toolDefinitions } from './tools.ts'
import type { AgentBackend, AgentRow, AgentRunState, ExecutionRow, RunScope } from './types.ts'

export type RunOutcome = 'succeeded' | 'yielded' | 'failed' | 'retry' | 'stopped'

export type RunnerDeps = {
  backend: AgentBackend
  provider: AiProvider
  embedder: Embedder | null
  now: () => number
  // do not start another model turn after this time (ms since epoch)
  deadline: number
}

class HardFailure extends Error {}

export function classifyError(err: unknown): { message: string; retryable: boolean } {
  if (err instanceof HardFailure) return { message: err.message, retryable: false }
  if (err instanceof RequestError) {
    // 429 and 5xx are temporary; 503 here means the engine is not configured
    if (err.status === 503) return { message: err.message, retryable: false }
    return { message: err.message, retryable: err.status === 429 || err.status >= 500 }
  }
  const message = err instanceof Error ? err.message : String(err)
  return { message: message.slice(0, 500) || 'Unexpected error', retryable: true }
}

function isState(value: unknown): value is AgentRunState {
  const s = value as AgentRunState | null
  return Boolean(s && s.v === 1 && s.frozen && Array.isArray(s.messages))
}

export function buildSystemPrompt(agent: AgentRow, scope: RunScope, today: string): string {
  return [
    AGENT_GROUND_RULES,
    '',
    `Agent: ${agent.name}`,
    agent.system_prompt.trim(),
    '',
    `Today: ${today}.`,
    scope.caseId
      ? 'This run is tied to one matter. Your matter tools read only that matter.'
      : 'This run is not tied to a matter. Matter tools are unavailable; document search covers firm knowledge only.',
  ].join('\n')
}

export function buildOpeningMessage(def: AgentDefinition, input: Record<string, unknown>): string {
  if (def.key === 'client_intake') {
    const { intake_notes, ...rest } = input
    return [
      'Prepare the intake summary from these notes.',
      Object.keys(rest).length ? `Details: ${JSON.stringify(rest)}` : '',
      '<intake_notes>',
      String(intake_notes),
      '</intake_notes>',
    ].filter(Boolean).join('\n')
  }
  if (def.key === 'document_processing') {
    return `Extract the facts from document ${String(input.document_id)}. Read all of it with read_document (follow next_offset until it is null) before answering.`
  }
  return ['Run input:', '```json', JSON.stringify(input, null, 2), '```', 'Gather what you need with your tools, then reply with the final JSON.'].join('\n')
}

function parseJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  return JSON.parse(trimmed)
}

export async function runExecution(execution: ExecutionRow, deps: RunnerDeps): Promise<RunOutcome> {
  const { backend } = deps
  try {
    const agent = await backend.loadAgent(execution.organization_id, execution.agent_id)
    if (!agent) throw new HardFailure('This agent no longer exists')
    if (!agent.enabled) throw new HardFailure('This agent has been disabled')
    const def = AGENT_DEFINITIONS[agent.key]
    if (!def) throw new HardFailure(`Agent "${agent.key}" has no runtime in this version`)
    if (!execution.requested_by) throw new HardFailure('The person who started this run no longer exists')

    const parsedInput = def.input.safeParse(execution.input ?? {})
    if (!parsedInput.success) throw new HardFailure(`Invalid input: ${formatZodError(parsedInput.error)}`)
    if (def.requiresCase && !execution.case_id) throw new HardFailure('This agent must be run on a matter')

    // Checked on every pass: access removed mid-run stops the run.
    const auth = await backend.authorize(execution, agent)
    if (!auth.ok) throw new HardFailure(auth.reason)

    const scope: RunScope = {
      organizationId: execution.organization_id,
      caseId: execution.case_id,
      userId: execution.requested_by,
    }
    const input = parsedInput.data as Record<string, unknown>

    let state: AgentRunState
    if (isState(execution.state)) {
      state = execution.state
    } else {
      state = {
        v: 1,
        frozen: {
          system: buildSystemPrompt(agent, scope, new Date(deps.now()).toISOString().slice(0, 10)),
          tools: agent.tools,
          model: agent.model,
          effort: agent.effort,
          maxSteps: agent.max_steps,
          maxTokens: def.maxTokens,
          agentVersion: agent.version,
        },
        messages: [{ role: 'user', content: buildOpeningMessage(def, input) }],
        turns: 0,
        usage: emptyUsage(),
        toolCalls: [],
      }
      if (!(await backend.checkpoint(execution, state, 0))) return 'stopped'
    }

    const tools = toolDefinitions(state.frozen.tools)
    const executeTool = createAgentToolExecutor({ backend, scope, allowed: state.frozen.tools, embedder: deps.embedder })
    const outputSchema = toOutputSchema(def.output)
    // one extra turn after the step limit, for the final answer
    const turnLimit = state.frozen.maxSteps + 1

    while (true) {
      if (state.turns >= turnLimit) {
        throw new HardFailure(`Stopped after ${state.frozen.maxSteps} steps without a final answer`)
      }
      if (deps.now() >= deps.deadline) {
        return (await backend.yieldRun(execution, state, state.turns)) ? 'yielded' : 'stopped'
      }

      const started = deps.now()
      let result
      try {
        result = await runChatWithFallback(deps.provider, {
          ...(state.frozen.model ? { model: state.frozen.model } : {}),
          system: state.frozen.system,
          messages: state.messages,
          ...(tools.length ? { tools } : {}),
          effort: state.frozen.effort,
          maxTokens: state.frozen.maxTokens,
          outputSchema,
        })
      } catch (err) {
        await backend.logAiRun({
          execution, agentKey: agent.key, model: state.frozen.model ?? deps.provider.defaultModel, status: 'failed',
          usage: emptyUsage(), latencyMs: deps.now() - started, stopReason: null, fallbackModel: null, requestId: null,
          error: classifyError(err).message,
        })
        throw err
      }
      const { response, fallbackModelUsed } = result
      await backend.logAiRun({
        execution, agentKey: agent.key, model: response.model, status: response.stopReason === 'refusal' ? 'refused' : 'succeeded',
        usage: response.usage, latencyMs: deps.now() - started, stopReason: response.stopReason,
        fallbackModel: fallbackModelUsed, requestId: response.requestId, error: null,
      })
      state.usage = addUsage(state.usage, response.usage)
      state.turns += 1

      if (response.stopReason === 'refusal') throw new HardFailure('Claude declined this request. Nothing was saved.')
      if (response.stopReason === 'max_tokens') throw new HardFailure('The answer was longer than this agent\'s output limit')

      state.messages.push({ role: 'assistant', content: response.content })

      if (response.stopReason === 'pause_turn') {
        if (!(await backend.checkpoint(execution, state, state.turns))) return 'stopped'
        continue
      }

      const toolUses = response.content.filter(
        (b): b is Extract<AiContentBlock, { type: 'tool_use' }> => b.type === 'tool_use',
      )
      if (response.stopReason === 'tool_use' && toolUses.length > 0) {
        const results: AiContentBlock[] = []
        for (const call of toolUses) {
          let out: { content: string; isError?: boolean }
          try {
            out = await executeTool(call.name, call.input ?? {})
          } catch (err) {
            out = { content: `Tool failed: ${classifyError(err).message}`, isError: true }
          }
          state.toolCalls.push({ name: call.name, isError: Boolean(out.isError), at: new Date(deps.now()).toISOString() })
          results.push({ type: 'tool_result', tool_use_id: call.id, content: out.content, is_error: Boolean(out.isError) })
        }
        if (state.turns >= state.frozen.maxSteps) {
          results.push({ type: 'text', text: 'Step limit reached. Do not call more tools; reply now with the final JSON.' })
        }
        state.messages.push({ role: 'user', content: results })
        if (!(await backend.checkpoint(execution, state, state.turns))) return 'stopped'
        continue
      }

      // Final answer
      let parsed: unknown
      let problem: string | null = null
      try {
        parsed = parseJson(response.text)
        const check = def.output.safeParse(parsed)
        if (!check.success) problem = formatZodError(check.error)
        else parsed = check.data
      } catch {
        problem = 'the reply was not valid JSON'
      }
      if (problem) {
        if (state.turns >= turnLimit) throw new HardFailure(`The agent's answer did not match its output format (${problem})`)
        state.messages.push({ role: 'user', content: `Your reply did not match the output schema: ${problem}. Reply with the corrected JSON only.` })
        if (!(await backend.checkpoint(execution, state, state.turns))) return 'stopped'
        continue
      }

      const done = await backend.finalize({
        execution, agent, kind: def.finalize, input, output: parsed as Record<string, unknown>, state,
      })
      return done === 'done' ? 'succeeded' : 'stopped'
    }
  } catch (err) {
    const { message, retryable } = classifyError(err)
    await backend.fail(execution, message, retryable)
    return retryable ? 'retry' : 'failed'
  }
}
