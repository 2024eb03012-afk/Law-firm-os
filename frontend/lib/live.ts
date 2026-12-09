// Live data mode: when Supabase is configured, the core pages read and write
// the organization's real records in Supabase (RLS-scoped). Otherwise the app
// runs in local demo mode against the fictional PGlite data.
import { supabase } from './supabase'

export const LIVE_DATA = supabase !== null

// The organization the data services scope to. Set by AuthProvider whenever
// the signed-in user's active organization changes; RLS still decides what
// each query may return.
let activeOrganizationId: string | null = null

export function setDataOrganization(id: string | null) {
  activeOrganizationId = id
}

export function dataOrganization(): string | null {
  return activeOrganizationId
}

/** Record ids are UUID strings in live mode and numbers in the demo database. */
export function asId(v: string | number): string | number {
  return LIVE_DATA ? String(v) : Number(v)
}
