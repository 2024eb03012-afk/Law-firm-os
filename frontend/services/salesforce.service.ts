// Salesforce (Phase 8). Everything that touches Salesforce goes through the
// `salesforce` Edge Function, which holds the tokens; the browser only reads
// the connection's non-secret status and settings, the proposed updates and
// the call log (all under RLS). Nothing here is a security boundary.
import { supabase, supabaseConfig } from '../lib/supabase'
import type { OrgRole, Tables } from '../types/database.types'
import type { ServiceResult } from './supabase.service'
import { friendlyError, functionError } from './team.service'

export type SfObject = 'Account' | 'Contact' | 'Lead'
export const SF_OBJECTS: SfObject[] = ['Account', 'Contact', 'Lead']
export type SfField = { name: string; label: string; type: string; updateable: boolean; nillable: boolean; length: number; picklist?: string[] }
export type SfObjectSummary = { name: SfObject; label: string; queryable: boolean; searchable: boolean; updateable: boolean; fields: SfField[] }
export type SfConfig = {
  login_url?: string; instance_url?: string; api_version?: string; connected_as?: string; inspected_at?: string
  objects?: Partial<Record<SfObject, SfObjectSummary>>; unavailable?: SfObject[]
  writable_fields?: Partial<Record<SfObject, string[]>>; daily_api_remaining?: number; daily_api_max?: number
}
export type SfConnection = Omit<Tables<'integration_connections'>, 'config'> & { config: SfConfig }
export type SfRecord = Record<string, unknown> & { Id: string; object?: SfObject }
export type CrmUpdate = Tables<'crm_updates'> & { changes: Record<string, { from: unknown; to: unknown }> }
export type IntegrationLog = Tables<'integration_logs'>
export type SfAccess = { manage: boolean; view: boolean; request: boolean }

const NOT_CONFIGURED = 'Supabase is not configured for this environment'
const ok = <T>(data: T): ServiceResult<T> => ({ data, error: null })
const fail = <T>(error: unknown): ServiceResult<T> => ({ data: null, error: friendlyError(error) })

async function call<T>(organizationId: string, action: string, body: Record<string, unknown> = {}): Promise<ServiceResult<T>> {
  if (!supabase) return fail(NOT_CONFIGURED)
  const { data, error } = await supabase.functions.invoke('salesforce', { body: { action, organizationId, ...body } })
  if (error) return fail(await functionError(error))
  return ok(data as T)
}

export const salesforceService = {
  async access(organizationId: string, role: OrgRole, isOrgAdmin: boolean): Promise<ServiceResult<SfAccess>> {
    if (isOrgAdmin) return ok({ manage: true, view: true, request: true })
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('role_permissions').select('permission')
      .eq('organization_id', organizationId).eq('role', role).in('permission', ['integrations.manage', 'crm.view', 'crm.request_update'])
    if (error) return fail(error)
    const held = new Set((data ?? []).map((r) => r.permission))
    return ok({ manage: held.has('integrations.manage'), view: held.has('crm.view'), request: held.has('crm.request_update') })
  },

  async connection(organizationId: string): Promise<ServiceResult<SfConnection | null>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('integration_connections').select('*')
      .eq('organization_id', organizationId).eq('integration_key', 'salesforce').is('user_id', null).maybeSingle()
    return error ? fail(error) : ok(data as SfConnection | null)
  },

  async listUpdates(organizationId: string): Promise<ServiceResult<CrmUpdate[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('crm_updates').select('*').eq('organization_id', organizationId).order('created_at', { ascending: false }).limit(100)
    return error ? fail(error) : ok((data ?? []) as CrmUpdate[])
  },

  async listLogs(organizationId: string): Promise<ServiceResult<IntegrationLog[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('integration_logs').select('*').eq('organization_id', organizationId)
      .eq('integration_key', 'salesforce').order('created_at', { ascending: false }).limit(100)
    return error ? fail(error) : ok(data ?? [])
  },

  // Administrators
  saveApp: (org: string, input: { loginUrl: string; clientId: string; clientSecret: string }) => call<{ ok: true }>(org, 'save_app', input),
  async authorize(org: string): Promise<ServiceResult<string>> {
    const r = await call<{ url: string }>(org, 'authorize', { returnTo: `${window.location.origin}/integrations/salesforce` })
    return r.error !== null ? r : ok(r.data.url)
  },
  inspect: (org: string) => call<{ ok: true; apiVersion: string; unavailable: SfObject[] }>(org, 'inspect'),
  setWritableFields: (org: string, object: SfObject, fields: string[]) => call<{ ok: true }>(org, 'set_writable_fields', { object, fields }),
  health: (org: string) => call<{ ok: boolean; error?: string; dailyApiRemaining?: number | null; dailyApiMax?: number | null }>(org, 'health'),
  disconnect: (org: string) => call<{ ok: true }>(org, 'disconnect'),

  // Members
  list: (org: string, object: SfObject, limit = 25) => call<{ object: SfObject; records: SfRecord[] }>(org, 'list', { object, limit }),
  search: (org: string, query: string, objects?: SfObject[]) => call<{ records: SfRecord[] }>(org, 'search', { query, objects }),
  get: (org: string, object: SfObject, id: string) => call<{ object: SfObject; record: SfRecord; writable: string[] }>(org, 'get', { object, id }),
  proposeUpdate: (org: string, input: { object: SfObject; id: string; changes: Record<string, unknown>; reason: string }) =>
    call<{ ok: true; updateId: string; approvalId: string }>(org, 'propose_update', input),
}

/** The callback URL to register in the Salesforce External Client App. */
export function salesforceCallbackUrl(): string | null {
  return supabaseConfig.configured ? `${supabaseConfig.url}/functions/v1/salesforce/callback` : null
}
