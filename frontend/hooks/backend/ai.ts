import { createBackendHook } from '../useBackendHook'

export const useRunCaseAnalysis = createBackendHook('/api/backend/ai/runCaseAnalysis')
export const useChatAssistant = createBackendHook('/api/backend/ai/chatAssistant')
export const useGenerateDraft = createBackendHook('/api/backend/ai/generateDraft')
export const useGenerateResearch = createBackendHook('/api/backend/ai/generateResearch')
