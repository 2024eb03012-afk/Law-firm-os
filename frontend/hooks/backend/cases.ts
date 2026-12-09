import { createBackendHook } from '../useBackendHook'
import * as live from '../../services/workspace.service'

export const useListCases = createBackendHook('/api/backend/cases/listCases', live.listCases)
export const useGetCaseDetail = createBackendHook('/api/backend/cases/getCaseDetail', live.getCaseDetail)
export const useCreateCase = createBackendHook('/api/backend/cases/createCase', live.createCase)
export const useUpdateCase = createBackendHook('/api/backend/cases/updateCase', live.updateCase)
export const useDeleteCase = createBackendHook('/api/backend/cases/deleteCase', live.deleteCase)
