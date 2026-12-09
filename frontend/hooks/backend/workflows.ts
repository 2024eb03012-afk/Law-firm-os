import { createBackendHook } from '../useBackendHook'
import { listWorkflows, runWorkflow, updateWorkflowExecution } from '../../services/ai-pages.service'

export const useListWorkflows = createBackendHook('/api/backend/workflows/listWorkflows', listWorkflows)
export const useRunWorkflow = createBackendHook('/api/backend/workflows/runWorkflow', runWorkflow)
export const useUpdateWorkflowExecution = createBackendHook('/api/backend/workflows/updateWorkflowExecution', updateWorkflowExecution)
