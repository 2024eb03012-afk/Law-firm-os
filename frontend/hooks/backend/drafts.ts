import { createBackendHook } from '../useBackendHook'
import { listDrafts, saveDraft } from '../../services/ai-pages.service'

export const useListDrafts = createBackendHook('/api/backend/drafts/listDrafts', listDrafts)
export const useSaveDraft = createBackendHook('/api/backend/drafts/saveDraft', saveDraft)
