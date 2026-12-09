import { createBackendHook } from '../useBackendHook'
import { listDocuments, createDocument, updateDocument } from '../../services/ai-pages.service'

export const useListDocuments = createBackendHook('/api/backend/documents/listDocuments', listDocuments)
export const useCreateDocument = createBackendHook('/api/backend/documents/createDocument', createDocument)
export const useUpdateDocument = createBackendHook('/api/backend/documents/updateDocument', updateDocument)
