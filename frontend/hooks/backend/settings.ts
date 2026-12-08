import { createBackendHook } from '../useBackendHook'

export const useListUsers = createBackendHook('/api/backend/settings/listUsers')
