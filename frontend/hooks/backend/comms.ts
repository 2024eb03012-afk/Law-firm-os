import { createBackendHook } from '../useBackendHook'

export const useListCommunications = createBackendHook('/api/backend/comms/listCommunications')
export const useCreateCommunication = createBackendHook('/api/backend/comms/createCommunication')
