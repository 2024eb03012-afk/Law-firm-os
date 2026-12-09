import { createBackendHook } from '../useBackendHook'
import { listUsers } from '../../services/workspace.service'

export const useListUsers = createBackendHook('/api/backend/settings/listUsers', listUsers)
