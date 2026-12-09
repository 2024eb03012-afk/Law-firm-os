import { createBackendHook } from '../useBackendHook'
import {
  createWebsiteInquiry,
  deleteWebsiteInquiry,
  listWebsiteInquiries,
  updateWebsiteInquiry,
} from '../../services/website-inquiries.service'

export const useListWebsiteInquiries = createBackendHook(
  '/api/backend/inquiries/listInquiries',
  listWebsiteInquiries,
)
export const useCreateWebsiteInquiry = createBackendHook(
  '/api/backend/inquiries/createInquiry',
  createWebsiteInquiry,
)
export const useUpdateWebsiteInquiry = createBackendHook(
  '/api/backend/inquiries/updateInquiry',
  updateWebsiteInquiry,
)
export const useDeleteWebsiteInquiry = createBackendHook(
  '/api/backend/inquiries/deleteInquiry',
  deleteWebsiteInquiry,
)
