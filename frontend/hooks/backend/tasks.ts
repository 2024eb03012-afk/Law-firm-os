import { createBackendHook } from '../useBackendHook'

export const useCreateTask = createBackendHook('/api/backend/tasks/createTask')
export const useUpdateTask = createBackendHook('/api/backend/tasks/updateTask')
