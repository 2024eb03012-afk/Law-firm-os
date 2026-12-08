import { describe, expect, it } from 'vitest'
import { validateSupabaseConfig } from './supabase'

const jwt = (role: string) =>
  ['eyJhbGciOiJIUzI1NiJ9', btoa(JSON.stringify({ role })).replace(/=+$/, ''), 'sig'].join('.')

describe('validateSupabaseConfig', () => {
  it('reports both missing values', () => {
    const res = validateSupabaseConfig(undefined, '')
    expect(res.configured).toBe(false)
    if (!res.configured) expect(res.issues).toHaveLength(2)
  })

  it('accepts a project URL with a publishable key', () => {
    expect(validateSupabaseConfig('https://abc.supabase.co', 'sb_publishable_123').configured).toBe(true)
  })

  it('accepts the legacy anon JWT', () => {
    expect(validateSupabaseConfig('https://abc.supabase.co', jwt('anon')).configured).toBe(true)
  })

  it('allows plain http only for local development', () => {
    expect(validateSupabaseConfig('http://127.0.0.1:54321', 'sb_publishable_1').configured).toBe(true)
    expect(validateSupabaseConfig('http://abc.supabase.co', 'sb_publishable_1').configured).toBe(false)
  })

  it('rejects an invalid URL', () => {
    expect(validateSupabaseConfig('not a url', 'sb_publishable_1').configured).toBe(false)
  })

  it('refuses secret keys in the browser', () => {
    expect(validateSupabaseConfig('https://abc.supabase.co', 'sb_secret_abc').configured).toBe(false)
    expect(validateSupabaseConfig('https://abc.supabase.co', jwt('service_role')).configured).toBe(false)
  })
})
