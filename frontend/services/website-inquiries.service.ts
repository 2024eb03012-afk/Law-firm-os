import { supabase } from '../lib/supabase'
import { dataOrganization } from '../lib/live'
import { friendlyError } from './team.service'
import type { TablesUpdate } from '../types/database.types'

export type ConsultationType = 'lemon_law_review' | 'other_consultation'
export type InquiryStatus = 'new' | 'contacted' | 'qualified' | 'converted' | 'archived'

export type WebsiteInquiryRow = {
  id: string
  organization_id: string
  first_name: string
  last_name: string
  phone: string | null
  email: string | null
  consultation_type: ConsultationType
  message: string
  status: InquiryStatus
  source: string
  notes: string | null
  assigned_to: string | null
  converted_case_id: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export type CreateWebsiteInquiryInput = {
  firstName: string
  lastName: string
  phone?: string
  email?: string
  consultationType: ConsultationType
  message: string
  source?: string
}

export const CONSULTATION_OPTIONS: Array<{ value: ConsultationType; label: string; description: string }> = [
  {
    value: 'lemon_law_review',
    label: 'Lemon Law Review',
    description: 'Vehicle defect, repeated warranty repairs, or buyback evaluation.',
  },
  {
    value: 'other_consultation',
    label: 'Other Consultation',
    description: 'General consumer protection, warranty, or legal consultation.',
  },
]

export const INQUIRY_STATUSES: Array<{ value: InquiryStatus; label: string }> = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'qualified', label: 'Qualified' },
  { value: 'converted', label: 'Converted' },
  { value: 'archived', label: 'Archived' },
]

export function consultationLabel(type: string): string {
  return type === 'lemon_law_review' ? 'Lemon Law Review' : 'Other Consultation'
}

export function validateInquiryInput(input: CreateWebsiteInquiryInput): string | null {
  if (!input.firstName.trim()) return 'First name is required'
  if (!input.lastName.trim()) return 'Last name is required'
  const email = input.email?.trim() ?? ''
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address'
  if (!['lemon_law_review', 'other_consultation'].includes(input.consultationType)) {
    return 'Select the consultation you are requesting'
  }
  if (!input.message.trim()) return 'Write your message below before submitting'
  return null
}

function org(): string {
  const id = dataOrganization()
  if (!id) throw new Error('No active organization')
  return id
}

export async function listWebsiteInquiries(): Promise<{ rows: WebsiteInquiryRow[] } | { error: string }> {
  if (!supabase) return { error: 'Supabase is not configured' }
  try {
    const { data, error } = await supabase
      .from('website_inquiries')
      .select('*')
      .eq('organization_id', org())
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) return { error: friendlyError(error) }
    return { rows: (data ?? []) as WebsiteInquiryRow[] }
  } catch (e) {
    return { error: friendlyError(e) }
  }
}

export async function createWebsiteInquiry(
  p: Record<string, unknown>,
): Promise<{ row: WebsiteInquiryRow } | { error: string }> {
  if (!supabase) return { error: 'Supabase is not configured' }
  const input: CreateWebsiteInquiryInput = {
    firstName: typeof p.firstName === 'string' ? p.firstName : '',
    lastName: typeof p.lastName === 'string' ? p.lastName : '',
    phone: typeof p.phone === 'string' ? p.phone : undefined,
    email: typeof p.email === 'string' ? p.email : undefined,
    consultationType: p.consultationType === 'other_consultation' ? 'other_consultation' : 'lemon_law_review',
    message: typeof p.message === 'string' ? p.message : '',
    source: typeof p.source === 'string' ? p.source : undefined,
  }
  const validation = validateInquiryInput(input)
  if (validation) return { error: validation }
  try {
    const { data, error } = await supabase
      .from('website_inquiries')
      .insert({
        organization_id: org(),
        first_name: input.firstName.trim(),
        last_name: input.lastName.trim(),
        phone: input.phone?.trim() || null,
        email: input.email?.trim() || null,
        consultation_type: input.consultationType,
        message: input.message.trim(),
        source: input.source?.trim() || 'website_form',
      })
      .select('*')
      .single()
    if (error) return { error: friendlyError(error) }
    return { row: data as WebsiteInquiryRow }
  } catch (e) {
    return { error: friendlyError(e) }
  }
}

export async function updateWebsiteInquiry(
  p: Record<string, unknown>,
): Promise<{ row: WebsiteInquiryRow } | { error: string }> {
  if (!supabase) return { error: 'Supabase is not configured' }
  const id = typeof p.id === 'string' ? p.id : ''
  if (!id) return { error: 'Inquiry ID is required' }
  try {
    const patch: TablesUpdate<'website_inquiries'> = {}
    if (typeof p.status === 'string') patch.status = p.status
    if (p.notes !== undefined) patch.notes = typeof p.notes === 'string' && p.notes.trim() ? p.notes.trim() : null
    if (p.assignedTo !== undefined) patch.assigned_to = typeof p.assignedTo === 'string' && p.assignedTo ? p.assignedTo : null
    if (p.convertedCaseId !== undefined) patch.converted_case_id = typeof p.convertedCaseId === 'string' && p.convertedCaseId ? p.convertedCaseId : null
    const { data, error } = await supabase
      .from('website_inquiries')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single()
    if (error) return { error: friendlyError(error) }
    return { row: data as WebsiteInquiryRow }
  } catch (e) {
    return { error: friendlyError(e) }
  }
}

export async function deleteWebsiteInquiry(p: Record<string, unknown>): Promise<{ ok: true } | { error: string }> {
  if (!supabase) return { error: 'Supabase is not configured' }
  const id = typeof p.id === 'string' ? p.id : ''
  if (!id) return { error: 'Inquiry ID is required' }
  try {
    const { error } = await supabase.from('website_inquiries').delete().eq('id', id)
    return error ? { error: friendlyError(error) } : { ok: true }
  } catch (e) {
    return { error: friendlyError(e) }
  }
}
