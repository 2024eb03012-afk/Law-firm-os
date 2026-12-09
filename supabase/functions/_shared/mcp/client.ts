// MCP client for external servers an administrator has approved
// (public.mcp_servers). Uses the official SDK over Streamable HTTP (or the
// older SSE transport when a server is configured for it).
// Addresses are checked by safety.ts before every connection.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { assertSafeUrl } from './safety.ts'

export { UnsafeUrlError, assertSafeUrl, isPrivateAddress } from './safety.ts'

export type ExternalServer = {
  id: string
  name: string
  url: string
  transport: 'streamable_http' | 'sse'
  auth_type: 'none' | 'oauth2' | 'bearer'
}

export type ExternalTool = { name: string; description: string | null; input_schema: Record<string, unknown> }

const TIMEOUT_MS = 30_000

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: number | undefined
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms) as unknown as number }),
  ])
}

export async function connectExternal(server: ExternalServer, token: string | null): Promise<Client> {
  const url = await assertSafeUrl(server.url)
  if (server.auth_type !== 'none' && !token) throw new Error('This server needs a token and none is saved.')
  const headers: Record<string, string> = {}
  if (token && server.auth_type !== 'none') headers.Authorization = `Bearer ${token}`
  const requestInit: RequestInit = { headers, redirect: 'error' }
  const transport = server.transport === 'sse'
    ? new SSEClientTransport(url, { requestInit })
    : new StreamableHTTPClientTransport(url, { requestInit })
  const client = new Client({ name: 'lawfirm-os', version: '1.0.0' })
  await withTimeout(client.connect(transport), TIMEOUT_MS, 'Connecting to the MCP server')
  return client
}

export async function listExternalTools(client: Client): Promise<ExternalTool[]> {
  const out: ExternalTool[] = []
  let cursor: string | undefined
  for (let page = 0; page < 10; page++) {
    const res = await withTimeout(client.listTools(cursor ? { cursor } : undefined), TIMEOUT_MS, 'Listing tools')
    for (const t of res.tools) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(t.name)) continue
      out.push({ name: t.name, description: t.description?.slice(0, 2000) ?? null, input_schema: t.inputSchema as Record<string, unknown> })
    }
    cursor = res.nextCursor
    if (!cursor) break
  }
  return out
}

/** Calls one tool and flattens its result to text for the model. */
export async function callExternalTool(client: Client, name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const res = await withTimeout(client.callTool({ name, arguments: args }), TIMEOUT_MS, `Tool ${name}`)
  const parts = (res.content as Array<{ type: string; text?: string }> | undefined) ?? []
  const text = parts.map((p) => (p.type === 'text' ? p.text ?? '' : `[${p.type} content omitted]`)).join('\n').trim()
    || (res.structuredContent ? JSON.stringify(res.structuredContent) : '')
  return { text: text.slice(0, 24000), isError: Boolean(res.isError) }
}
