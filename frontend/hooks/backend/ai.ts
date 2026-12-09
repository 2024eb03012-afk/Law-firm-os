import { createBackendHook } from '../useBackendHook'
import { runCaseAnalysis, generateDraft, generateResearch } from '../../services/ai-pages.service'

export const useRunCaseAnalysis = createBackendHook('/api/backend/ai/runCaseAnalysis', runCaseAnalysis)
// Live mode streams from the ai-chat Edge Function instead (see AiCommandCenter).
export const useChatAssistant = createBackendHook('/api/backend/ai/chatAssistant')
export const useListDemoConversations = createBackendHook('/api/backend/ai/listConversations')
export const useGetDemoConversation = createBackendHook('/api/backend/ai/getConversation')
export const useDeleteDemoConversation = createBackendHook('/api/backend/ai/deleteConversation')
export const useGenerateDraft = createBackendHook('/api/backend/ai/generateDraft', generateDraft)
export const useGenerateResearch = createBackendHook('/api/backend/ai/generateResearch', generateResearch)
