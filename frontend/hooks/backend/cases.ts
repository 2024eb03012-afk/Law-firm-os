import { createBackendHook } from '../useBackendHook'

export const useListCases = createBackendHook('/api/backend/cases/listCases')
export const useGetCaseDetail = createBackendHook('/api/backend/cases/getCaseDetail')
export const useCreateCase = createBackendHook('/api/backend/cases/createCase')
export const useUpdateCase = createBackendHook('/api/backend/cases/updateCase')
export const useDeleteCase = createBackendHook('/api/backend/cases/deleteCase')
