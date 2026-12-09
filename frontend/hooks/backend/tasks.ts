import { createBackendHook } from '../useBackendHook'
import { createTask, updateTask } from '../../services/workspace.service'

export const useCreateTask = createBackendHook('/api/backend/tasks/createTask', createTask)
export const useUpdateTask = createBackendHook('/api/backend/tasks/updateTask', updateTask)
