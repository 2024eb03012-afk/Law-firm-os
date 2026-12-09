// Gmail: each member connects their own Google account and sends case email
// through it after attorney approval.
//
// The browser never sees a Google token or the client secret. It reads the
// connection's status and the email log under RLS, writes email drafts to
// `communications` (the database guard locks the sender, approval and send
// fields), and calls the gmail-* Edge Functions for OAuth, token checks,
// disconnecting and retries. Nothing here is a security boundary.
import { supabase } from '../lib/supabase'
import type { OrgRole, Tables } from '../types/database.types'
import type { ServiceResult } from './supabase.service'
import { friendlyError, functionError } from './team.service'

export type EmailConnection = Tables<'email_connections'>
export type TeamConnection = EmailConnection & { profile: { full_name: string | null; email: string | null } | null }
export type EmailLog = Tables<'email_logs'>
export type GmailAccess = { send: boolean; manage: boolean }
export type GmailSetup = { configured: boolean; redirectUri: string; scopes: string[] }
export type EmailAttachment = { document_id: string; file_name: string; mime_type: string | null; size_bytes: number }
export type CaseEmail = Pick<Tables<'communications'>,
  'id' | 'case_id' | 'status' | 'subject' | 'body' | 'to_address' | 'cc_address' | 'bcc_address' | 'from_address' | 'send_via' |
  'external_message_id' | 'provider_thread_id' | 'sent_at' | 'error' | 'send_result_unknown' | 'approval_id' | 'created_by' |
  'created_at' | 'updated_at' | 'next_attempt_at' | 'send_attempts'> & { attachments: EmailAttachment[] }
export type AttachableDocument = { id: string; title: string; file_name: string | null; size_bytes: number }
export type EmailDraft = { to: string; cc: string; bcc: string; subject: string; body: string; attachments: string[] }

export const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024
const EMAIL_COLUMNS = 'id, case_id, status, subject, body, to_address, cc_address, bcc_address, from_address, send_via, external_message_id, provider_thread_id, sent_at, error, send_result_unknown, approval_id, created_by, created_at, updated_at, next_attempt_at, send_attempts, attachments'
const NOT_CONFIGURED = 'Supabase is not configured for this environment'
const ok = <T>(data: T): ServiceResult<T> => ({ data, error: null })
const fail = <T>(error: unknown): ServiceResult<T> => ({ data: null, error: friendlyError(error) })

async function invoke<T>(fn: string, body: Record<string, unknown>): Promise<ServiceResult<T>> {
  if (!supabase) return fail(NOT_CONFIGURED)
  const { data, error } = await supabase.functions.invoke(fn, { body })
  if (error) return fail(await functionError(error))
  return ok(data as T)
}

/** Same address rules as the server (plain addresses, no display names). */
const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/
export function addressProblem(raw: string, label: string, required = false): string | null {
  const parts = raw.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean)
  if (required && parts.length === 0) return `${label}: add at least one address`
  const badOne = parts.find((p) => p.length > 254 || !ADDRESS.test(p))
  return badOne ? `${label}: "${badOne}" is not a valid email address` : null
}
const normalizeList = (raw: string) => raw.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean).join(', ') || null

export function newIdempotencyKey(): string {
  return `compose-${crypto.randomUUID().replace(/-/g, '')}`
}

export const gmailService = {
  async access(organizationId: string, role: OrgRole, isOrgAdmin: boolean): Promise<ServiceResult<GmailAccess>> {
    if (isOrgAdmin) return ok({ send: true, manage: true })
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('role_permissions').select('permission')
      .eq('organization_id', organizationId).eq('role', role).in('permission', ['email.send', 'integrations.manage'])
    if (error) return fail(error)
    const held = new Set((data ?? []).map((r) => r.permission))
    return ok({ send: held.has('email.send'), manage: held.has('integrations.manage') })
  },

  async connection(organizationId: string, userId: string): Promise<ServiceResult<EmailConnection | null>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('email_connections').select('*')
      .eq('organization_id', organizationId).eq('user_id', userId).eq('provider', 'gmail').maybeSingle()
    return error ? fail(error) : ok(data)
  },

  /** Integration administrators: every member's connection (status only). */
  async teamConnections(organizationId: string): Promise<ServiceResult<TeamConnection[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('email_connections').select('*, profile:profiles(full_name, email)')
      .eq('organization_id', organizationId).order('updated_at', { ascending: false })
    return error ? fail(error) : ok((data ?? []) as unknown as TeamConnection[])
  },

  async logs(organizationId: string): Promise<ServiceResult<EmailLog[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('email_logs').select('*')
      .eq('organization_id', organizationId).order('created_at', { ascending: false }).limit(100)
    return error ? fail(error) : ok(data ?? [])
  },

  setup(organizationId: string) {
    return invoke<GmailSetup>('gmail-oauth-start', { organizationId, check: true })
  },

  /** Starts Google sign-in; the browser leaves the app and comes back to /integrations/gmail. */
  async connect(organizationId: string): Promise<ServiceResult<null>> {
    const res = await invoke<{ url: string }>('gmail-oauth-start', { organizationId, returnTo: `${window.location.origin}/integrations/gmail` })
    if (res.error !== null) return res
    if (!/^https:\/\/accounts\.google\.com\//.test(res.data.url)) return fail('Unexpected sign-in address')
    window.location.assign(res.data.url)
    return ok(null)
  },

  check(organizationId: string) {
    return invoke<{ status: string; emailAddress: string | null; lastRefreshedAt: string | null }>('gmail-token-refresh', { organizationId })
  },

  disconnect(organizationId: string, userId?: string) {
    return invoke<{ status: string; revoked: boolean }>('gmail-disconnect', { organizationId, ...(userId ? { userId } : {}) })
  },

  retry(organizationId: string, communicationId: string, confirmNotSent = false) {
    return invoke<{ status: string; messageId?: string; error?: string }>('gmail-send', { organizationId, communicationId, action: 'retry', confirmNotSent })
  },

  // -------------------------------------------------------------------------
  // Case email
  // -------------------------------------------------------------------------
  async caseEmails(caseId: string): Promise<ServiceResult<CaseEmail[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('communications').select(EMAIL_COLUMNS)
      .eq('case_id', caseId).eq('send_via', 'gmail').order('created_at', { ascending: false })
    return error ? fail(error) : ok((data ?? []) as unknown as CaseEmail[])
  },

  async email(id: string): Promise<ServiceResult<CaseEmail | null>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('communications').select(EMAIL_COLUMNS).eq('id', id).maybeSingle()
    return error ? fail(error) : ok(data as unknown as CaseEmail | null)
  },

  /** Uploaded files of this case that can be attached. */
  async attachableDocuments(caseId: string): Promise<ServiceResult<AttachableDocument[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('documents').select('id, title, file_name, size_bytes')
      .eq('case_id', caseId).not('storage_path', 'is', null).not('size_bytes', 'is', null).order('created_at', { ascending: false }).limit(200)
    return error ? fail(error) : ok((data ?? []) as AttachableDocument[])
  },

  async createEmail(p: { organizationId: string; caseId: string; draft: EmailDraft; submit: boolean; idempotencyKey: string }): Promise<ServiceResult<{ id: string; status: string }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('communications').insert({
      organization_id: p.organizationId, case_id: p.caseId, channel: 'email', direction: 'outbound', send_via: 'gmail',
      to_address: normalizeList(p.draft.to), cc_address: normalizeList(p.draft.cc), bcc_address: normalizeList(p.draft.bcc),
      subject: p.draft.subject.trim(), body: p.draft.body, attachments: p.draft.attachments.map((id) => ({ document_id: id })),
      status: p.submit ? 'pending_approval' : 'draft', idempotency_key: p.idempotencyKey,
    }).select('id, status').single()
    if (error) {
      if (error.code === '23505') return fail('This email was already saved. Reload the case to see it.')
      return fail(error)
    }
    return ok(data)
  },

  async updateEmail(id: string, draft: EmailDraft, submit: boolean): Promise<ServiceResult<{ id: string; status: string }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('communications').update({
      to_address: normalizeList(draft.to), cc_address: normalizeList(draft.cc), bcc_address: normalizeList(draft.bcc),
      subject: draft.subject.trim(), body: draft.body, attachments: draft.attachments.map((id) => ({ document_id: id })),
    }).eq('id', id).select('id, status').single()
    if (error) return fail(error)
    if (!submit) return ok(data)
    return this.setStatus(id, 'pending_approval')
  },

  async setStatus(id: string, status: 'draft' | 'pending_approval' | 'cancelled'): Promise<ServiceResult<{ id: string; status: string }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('communications').update({ status }).eq('id', id).select('id, status').single()
    return error ? fail(error) : ok(data)
  },
}
