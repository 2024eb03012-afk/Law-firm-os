// Zod validation and request/origin parsing for the ai-chat Edge Function.
import { z } from 'zod'
import type { AiEffort, AiPurpose } from './types.ts'

export class RequestError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const AI_PURPOSES = ['chat', 'research', 'case_analysis', 'drafting', 'intake', 'review'] as const
export const AI_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

const DEFAULT_EFFORT_BY_PURPOSE: Record<AiPurpose, AiEffort> = {
  chat: 'medium',
  intake: 'medium',
  drafting: 'medium',
  research: 'high',
  case_analysis: 'high',
  review: 'high',
}

export const aiChatRequestSchema = z.object({
  organizationId: z.string().uuid('organizationId must be a UUID'),
  conversationId: z.string().uuid('conversationId must be a UUID').optional().nullable(),
  caseId: z.string().uuid('caseId must be a UUID').optional().nullable(),
  model: z.string().trim().max(100).optional().nullable(),
  purpose: z.enum(AI_PURPOSES).default('chat'),
  message: z
    .string()
    .trim()
    .min(1, 'message is required')
    .max(32000, 'message must be 32,000 characters or fewer'),
  stream: z.boolean().default(false),
  effort: z.enum(AI_EFFORTS).optional(),
  maxTokens: z.number().int().min(128).max(16384).default(4096),
  enableTools: z.boolean().default(true),
  enableRag: z.boolean().default(true),
  outputSchema: z.record(z.string(), z.unknown()).optional().nullable(),
})

export type ParsedAiChatRequest = Omit<z.infer<typeof aiChatRequestSchema>, 'effort'> & {
  effort: AiEffort
}

export function parseAiChatRequest(body: unknown): ParsedAiChatRequest {
  const parsed = aiChatRequestSchema.safeParse(body)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    throw new RequestError(400, first?.message || 'Invalid AI request payload')
  }
  const v = parsed.data
  if (v.outputSchema && v.stream) {
    throw new RequestError(400, 'Structured output requests cannot be streamed')
  }
  return {
    ...v,
    effort: v.effort ?? DEFAULT_EFFORT_BY_PURPOSE[v.purpose],
  }
}

const DEFAULT_ORIGINS = ['http://localhost:5199', 'http://localhost:5173']

export function parseOrigins(raw: string | undefined): string[] {
  const list = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//.test(s))
  return list.length > 0 ? list : DEFAULT_ORIGINS
}
