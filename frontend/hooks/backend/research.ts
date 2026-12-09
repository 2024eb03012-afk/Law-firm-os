import { createBackendHook } from '../useBackendHook'
import { listResearch } from '../../services/ai-pages.service'

export const useListResearch = createBackendHook('/api/backend/research/listResearch', listResearch)
