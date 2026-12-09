import { createBackendHook } from '../useBackendHook'
import { listCommunications, createCommunication } from '../../services/ai-pages.service'

export const useListCommunications = createBackendHook('/api/backend/comms/listCommunications', listCommunications)
export const useCreateCommunication = createBackendHook('/api/backend/comms/createCommunication', createCommunication)
