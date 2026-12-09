import { createBackendHook } from '../useBackendHook'
import { getAnalytics } from '../../services/workspace.service'

export const useGetAnalytics = createBackendHook('/api/backend/analytics/getAnalytics', getAnalytics)
