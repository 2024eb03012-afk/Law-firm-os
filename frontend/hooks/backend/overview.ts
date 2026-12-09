import { createBackendHook } from '../useBackendHook'
import { getOverview } from '../../services/workspace.service'

export const useGetOverview = createBackendHook('/api/backend/overview/getOverview', getOverview)
