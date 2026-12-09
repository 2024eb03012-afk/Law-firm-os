// Address checks for external MCP servers, and naming of their tools.
//
// Only https addresses on the public internet are allowed: hosts that resolve
// to loopback, private, link-local or metadata addresses are refused, so an
// MCP server entry cannot be used to reach the platform's internal network.
// (No dependencies, so the checks are unit tested under Node.)

export class UnsafeUrlError extends Error {}

const BLOCKED_HOST = /(^localhost$)|(\.localhost$)|(\.local$)|(\.internal$)|(^metadata\.google\.internal$)|(\.supabase\.internal$)/i

/** true when an IP address is not on the public internet */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (v.includes(':')) {
    if (v === '::' || v === '::1') return true
    if (v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb')) return true // link-local
    if (v.startsWith('fc') || v.startsWith('fd')) return true // unique local
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    return mapped ? isPrivateAddress(mapped[1]) : false
  }
  const p = v.split('.').map(Number)
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = p
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || a >= 224
}

type DnsResolver = (host: string, type: 'A' | 'AAAA') => Promise<string[]>

function defaultResolver(): DnsResolver | null {
  const deno = (globalThis as { Deno?: { resolveDns?: DnsResolver } }).Deno
  return deno?.resolveDns ? (h, t) => deno.resolveDns!(h, t) : null
}

/** Refuses anything but https to a public host. */
export async function assertSafeUrl(raw: string, resolve: DnsResolver | null = defaultResolver()): Promise<URL> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new UnsafeUrlError('The server address is not a valid URL.')
  }
  if (url.protocol !== 'https:') throw new UnsafeUrlError('MCP servers must use https.')
  if (url.username || url.password) throw new UnsafeUrlError('Put credentials in the server token, not in the address.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (BLOCKED_HOST.test(host)) throw new UnsafeUrlError('That host is not reachable from LawFirm OS.')
  if (/^[\d.]+$/.test(host) || host.includes(':')) {
    if (isPrivateAddress(host)) throw new UnsafeUrlError('Private and internal addresses are not allowed.')
    return url
  }
  if (resolve) {
    const results = await Promise.allSettled([resolve(host, 'A'), resolve(host, 'AAAA')])
    const addrs = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    if (addrs.length === 0) throw new UnsafeUrlError('The server address could not be resolved.')
    if (addrs.some(isPrivateAddress)) throw new UnsafeUrlError('That host resolves to a private or internal address.')
  }
  return url
}


/** Name Claude sees for an external tool: mcp_<server prefix>_<tool>, at most 64 characters. */
export function brainToolName(serverId: string, tool: string): string {
  return `mcp_${serverId.replace(/-/g, '').slice(0, 6)}_${tool}`.slice(0, 64)
}
