import { createBackendHook } from '../useBackendHook'

export const useListDrafts = createBackendHook('/api/backend/drafts/listDrafts')
export const useSaveDraft = createBackendHook('/api/backend/drafts/saveDraft')
