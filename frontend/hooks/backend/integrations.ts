import { createBackendHook } from '../useBackendHook'

export const useListIntegrations = createBackendHook('/api/backend/integrations/listIntegrations')
export const useUpdateIntegration = createBackendHook('/api/backend/integrations/updateIntegration')
