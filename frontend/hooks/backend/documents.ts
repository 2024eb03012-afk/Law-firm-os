import { createBackendHook } from '../useBackendHook'

export const useListDocuments = createBackendHook('/api/backend/documents/listDocuments')
export const useCreateDocument = createBackendHook('/api/backend/documents/createDocument')
export const useUpdateDocument = createBackendHook('/api/backend/documents/updateDocument')
