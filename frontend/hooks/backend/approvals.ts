import { createBackendHook } from '../useBackendHook'

export const useListApprovals = createBackendHook('/api/backend/approvals/listApprovals')
export const useResolveApproval = createBackendHook('/api/backend/approvals/resolveApproval')
