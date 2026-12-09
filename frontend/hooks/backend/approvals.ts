import { createBackendHook } from '../useBackendHook'
import { listApprovals, resolveApproval } from '../../services/workspace.service'

export const useListApprovals = createBackendHook('/api/backend/approvals/listApprovals', listApprovals)
export const useResolveApproval = createBackendHook('/api/backend/approvals/resolveApproval', resolveApproval)
