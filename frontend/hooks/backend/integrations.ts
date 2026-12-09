import { createBackendHook } from '../useBackendHook'
import { listIntegrations, updateIntegration } from '../../services/integrations.service'

export const useListIntegrations = createBackendHook('/api/backend/integrations/listIntegrations', listIntegrations)
export const useUpdateIntegration = createBackendHook('/api/backend/integrations/updateIntegration', updateIntegration)
