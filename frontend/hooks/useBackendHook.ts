import { useCallback, useRef, useState } from 'react'
import { authService } from '../services/supabase.service'
import { LIVE_DATA } from '../lib/live'

type HookOptions = {
  cachePolicy?: 'stale-while-revalidate' | 'network-only'
}

type TriggerOptions = {
  skipCache?: boolean
}

const responseCache = new Map<string, unknown>()

/** Forget cached responses, e.g. when the signed-in user changes. */
export function clearBackendCache() {
  responseCache.clear()
}

// The API server requires the caller's Supabase access token when Supabase is
// configured. In local demo mode there is no session and no header is sent.
async function authHeaders(): Promise<Record<string, string>> {
  const token = await authService.getAccessToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/**
 * A live implementation runs instead of the demo endpoint whenever Supabase
 * is configured (see lib/live.ts). Endpoints without one still call the local
 * demo server, which also requires a signed-in session in that mode.
 */
export type LiveImpl = (params: Record<string, unknown>) => Promise<unknown>

export function createBackendHook<TParams = Record<string, unknown>, TResult = Record<string, unknown>>(
  endpoint: string,
  live?: LiveImpl,
) {
  const useLive = Boolean(live) && LIVE_DATA
  return function useBackendEndpoint(options?: HookOptions) {
    const cachePolicy = options?.cachePolicy
    const [data, setData] = useState<TResult | null>(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const inflightRef = useRef(0)

    const trigger = useCallback(
      async (params?: TParams, triggerOpts?: TriggerOptions): Promise<TResult & { error?: string }> => {
        const key = `${endpoint}:${JSON.stringify(params ?? {})}`
        if (cachePolicy === 'stale-while-revalidate' && !triggerOpts?.skipCache && responseCache.has(key)) {
          setData(responseCache.get(key) as TResult)
        }

        const reqId = ++inflightRef.current
        setLoading(true)
        setError(null)
        try {
          if (useLive) {
            const json = (await live!((params ?? {}) as Record<string, unknown>)) as TResult & { error?: string }
            if (json && typeof json === 'object' && 'error' in json && json.error) {
              if (reqId === inflightRef.current) setError(String(json.error))
              return json
            }
            responseCache.set(key, json)
            if (reqId === inflightRef.current) setData(json)
            return json
          }
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
            body: JSON.stringify(params ?? {}),
          })
          const json = (await res.json()) as TResult & { error?: string }
          if (!res.ok) {
            const msg = json?.error || `Request failed (${res.status})`
            if (reqId === inflightRef.current) setError(msg)
            return { error: msg } as TResult & { error?: string }
          }
          responseCache.set(key, json)
          if (reqId === inflightRef.current) {
            setData(json)
            if (json && typeof json === 'object' && 'error' in json && json.error) {
              setError(String(json.error))
            }
          }
          return json
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (reqId === inflightRef.current) setError(msg)
          return { error: msg } as TResult & { error?: string }
        } finally {
          if (reqId === inflightRef.current) setLoading(false)
        }
      },
      [cachePolicy],
    )

    return { data, loading, error, trigger }
  }
}
