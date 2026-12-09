// Allowlisted AI chat models supported by the Command Center model switcher.
import { RequestError } from './schema.ts'

export type AiModelProvider = 'anthropic' | 'gemini' | 'openai'

export type AiModelSpec = {
  id: string
  label: string
  provider: AiModelProvider
  fallbackModel: string | null
  status: 'available' | 'coming_soon'
}

export const DEFAULT_CHAT_MODEL = 'claude-opus-5-5'

export const AI_CHAT_MODELS: readonly AiModelSpec[] = [
  {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    provider: 'anthropic',
    fallbackModel: 'claude-sonnet-5-5',
    status: 'available',
  },
  {
    id: 'gemini-3-flash-preview',
    label: 'Gemini',
    provider: 'gemini',
    fallbackModel: 'gemini-2.5-flash',
    status: 'available',
  },
  {
    id: 'gpt-astra-6',
    label: 'GPT Astra 6',
    provider: 'openai',
    fallbackModel: null,
    status: 'coming_soon',
  },
] as const

const MODEL_MAP = new Map(AI_CHAT_MODELS.map((m) => [m.id, m]))

export function resolveRequestedModel(rawModel?: string | null): AiModelSpec {
  const id = rawModel?.trim() || DEFAULT_CHAT_MODEL
  const spec = MODEL_MAP.get(id)
  if (!spec) {
    throw new RequestError(400, `Unsupported AI model "${id}"`)
  }
  if (spec.status === 'coming_soon') {
    throw new RequestError(503, `${spec.label} is coming soon (OpenAI integration is pending configuration).`)
  }
  return spec
}
