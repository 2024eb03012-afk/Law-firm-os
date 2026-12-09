import claudeIcon from '../assets/integrations/claude-icon.png'
import geminiIcon from '../assets/integrations/gemini-icon.png'
import chatgptIcon from '../assets/integrations/chatgpt-icon.png'

export type CommandCenterModel = {
  id: string
  label: string
  shortLabel: string
  providerLabel: string
  icon: string
  available: boolean
  statusBadge?: string
}

export const DEFAULT_COMMAND_CENTER_MODEL = 'claude-opus-5-5'

export const COMMAND_CENTER_MODELS: readonly CommandCenterModel[] = [
  {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    shortLabel: 'Claude Opus 5.5',
    providerLabel: 'Anthropic',
    icon: claudeIcon,
    available: true,
  },
  {
    id: 'gemini-3-flash-preview',
    label: 'Gemini 3 Flash',
    shortLabel: 'Gemini',
    providerLabel: 'Google Gemini',
    icon: geminiIcon,
    available: true,
  },
  {
    id: 'gpt-astra-6',
    label: 'GPT Astra 6',
    shortLabel: 'GPT Astra 6',
    providerLabel: 'OpenAI',
    icon: chatgptIcon,
    available: false,
    statusBadge: 'Coming soon',
  },
] as const

export function getCommandCenterModel(modelId?: string | null): CommandCenterModel {
  if (!modelId) return COMMAND_CENTER_MODELS[0]!
  const exact = COMMAND_CENTER_MODELS.find((m) => m.id === modelId)
  if (exact) return exact
  if (modelId.startsWith('gemini')) return COMMAND_CENTER_MODELS[1]!
  if (modelId.startsWith('gpt')) return COMMAND_CENTER_MODELS[2]!
  return COMMAND_CENTER_MODELS[0]!
}

export function formatModelBadge(modelId?: string | null): string {
  if (!modelId) return 'Claude Opus 5.5'
  if (modelId.startsWith('gemini')) {
    return modelId === 'gemini-3-flash-preview' ? 'Gemini 3 Flash' : modelId
  }
  if (modelId === 'claude-opus-5-5') return 'Claude Opus 5.5'
  if (modelId === 'claude-sonnet-5-5') return 'Claude Sonnet 5.5'
  if (modelId === 'gpt-astra-6') return 'GPT Astra 6'
  return modelId
}

export type ModelSplitInput = {
  model: string
  runs: number
  tokens: number
  cost?: string | number
}

export type AiModelUsageRow = {
  family: 'claude' | 'gemini' | 'openai'
  label: string
  providerLabel: string
  icon: string
  color: string
  available: boolean
  statusBadge?: string
  runs: number
  tokens: number
  cost: number
  sharePct: number
  modelsUsed: string[]
}

function classifyFamily(modelName: string): 'claude' | 'gemini' | 'openai' {
  const lower = modelName.toLowerCase()
  if (lower.includes('gemini')) return 'gemini'
  if (lower.includes('gpt') || lower.includes('openai') || lower.includes('astra')) return 'openai'
  return 'claude'
}

export function summarizeAiModelsUsage(split: readonly ModelSplitInput[]): AiModelUsageRow[] {
  const buckets: Record<'claude' | 'gemini' | 'openai', { runs: number; tokens: number; cost: number; models: Set<string> }> = {
    claude: { runs: 0, tokens: 0, cost: 0, models: new Set() },
    gemini: { runs: 0, tokens: 0, cost: 0, models: new Set() },
    openai: { runs: 0, tokens: 0, cost: 0, models: new Set() },
  }

  for (const row of split) {
    const fam = classifyFamily(row.model || '')
    buckets[fam].runs += Number(row.runs) || 0
    buckets[fam].tokens += Number(row.tokens) || 0
    buckets[fam].cost += Number(row.cost ?? 0) || 0
    if (row.model) buckets[fam].models.add(row.model)
  }

  const totalRuns = buckets.claude.runs + buckets.gemini.runs + buckets.openai.runs
  const pct = (runs: number) => (totalRuns > 0 ? Math.round((runs / totalRuns) * 100) : 0)

  return [
    {
      family: 'claude',
      label: 'Claude Opus 5.5',
      providerLabel: 'Anthropic',
      icon: claudeIcon,
      color: '#D97757',
      available: true,
      statusBadge: 'Live',
      runs: buckets.claude.runs,
      tokens: buckets.claude.tokens,
      cost: buckets.claude.cost,
      sharePct: pct(buckets.claude.runs),
      modelsUsed: [...buckets.claude.models],
    },
    {
      family: 'gemini',
      label: 'Gemini',
      providerLabel: 'Google Gemini',
      icon: geminiIcon,
      color: '#2563EB',
      available: true,
      statusBadge: 'Live',
      runs: buckets.gemini.runs,
      tokens: buckets.gemini.tokens,
      cost: buckets.gemini.cost,
      sharePct: pct(buckets.gemini.runs),
      modelsUsed: [...buckets.gemini.models],
    },
    {
      family: 'openai',
      label: 'GPT Astra 6',
      providerLabel: 'OpenAI',
      icon: chatgptIcon,
      color: '#10A37F',
      available: false,
      statusBadge: 'Coming soon',
      runs: buckets.openai.runs,
      tokens: buckets.openai.tokens,
      cost: buckets.openai.cost,
      sharePct: pct(buckets.openai.runs),
      modelsUsed: [...buckets.openai.models],
    },
  ]
}
