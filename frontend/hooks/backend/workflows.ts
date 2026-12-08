import { createBackendHook } from '../useBackendHook'

export const useListWorkflows = createBackendHook('/api/backend/workflows/listWorkflows')
export const useRunWorkflow = createBackendHook('/api/backend/workflows/runWorkflow')
export const useUpdateWorkflowExecution = createBackendHook('/api/backend/workflows/updateWorkflowExecution')
