// Safe fetching of a web link for the Company Knowledge Base (no
// dependencies, testable in Node).
//
// The server fetches the page, so the URL is treated as hostile (SSRF):
// - http/https only, default ports only, no user:password@
// - no localhost, internal names or IP literals in private, loopback,
//   link-local, carrier-grade NAT, multicast or reserved ranges; numeric
//   hostname tricks (2130706433, 0x7f.1, 0177.0.0.1) are refused outright
// - when the runtime can resolve DNS, every address the name resolves to is
//   checked too
// - redirects are followed by hand (at most 5) and every hop is re-checked
// - a time limit and a size limit apply
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>
export type Resolve = (host: string) => Promise<string[]>

export class LinkError extends Error {}

export const MAX_LINK_BYTES = 10 * 1024 * 1024
const MAX_REDIRECTS = 5

const BLOCKED_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa)$/i

function ipv4Private(ip: string): boolean {
  const p = ip.split('.').map(Number)
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = p as [number, number, number, number]
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0)
    || (a === 198 && (b === 18 || b === 19))
}

function ipv6Private(ip: string): boolean {
  const s = ip.toLowerCase().replace(/^\[|\]$/g, '')
  if (s === '::' || s === '::1') return true
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (mapped) return ipv4Private(mapped[1]!)
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s) || s.startsWith('64:ff9b') || s.startsWith('2001:db8')
}

export function isPrivateAddress(ip: string): boolean {
  return ip.includes(':') ? ipv6Private(ip) : ipv4Private(ip)
}

/** Throws LinkError when the URL may not be fetched. Returns the normalized URL. */
export function checkUrl(raw: string): URL {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    throw new LinkError('Enter a full web address starting with https://')
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new LinkError('Only http and https links can be added')
  if (u.username || u.password) throw new LinkError('Links with a user name or password are not allowed')
  if (u.port && !((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80'))) {
    throw new LinkError('Links on non-standard ports are not allowed')
  }
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host.startsWith('[') || host.includes(':')) throw new LinkError('Links to IP addresses are not allowed')
  // Any host made only of decimal, octal or hex number labels is an IP address in disguise.
  if (host.split('.').every((label) => /^(0x[0-9a-f]*|[0-9]+)$/i.test(label))) {
    throw new LinkError('Links to IP addresses are not allowed')
  }
  if (!host.includes('.') || BLOCKED_NAMES.test(host)) throw new LinkError('Links to internal addresses are not allowed')
  u.hash = ''
  return u
}

async function checkResolved(u: URL, resolve?: Resolve) {
  if (!resolve) return
  let addrs: string[]
  try {
    addrs = await resolve(u.hostname)
  } catch {
    throw new LinkError('The website’s address could not be found')
  }
  if (addrs.length === 0) throw new LinkError('The website’s address could not be found')
  if (addrs.some(isPrivateAddress)) throw new LinkError('Links to internal addresses are not allowed')
}

export type Fetched = { url: string; contentType: string; bytes: Uint8Array<ArrayBuffer> }

export async function fetchLink(raw: string, fetchFn: Fetch, resolve?: Resolve, maxBytes = MAX_LINK_BYTES): Promise<Fetched> {
  let url = checkUrl(raw)
  for (let hop = 0; ; hop++) {
    await checkResolved(url, resolve)
    let res: Response
    try {
      res = await fetchFn(url.toString(), {
        redirect: 'manual',
        headers: { 'User-Agent': 'LawFirmOS-KnowledgeBase/1.0', Accept: 'text/html,text/plain,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document;q=0.9,*/*;q=0.1' },
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      throw new LinkError('The website did not answer in time')
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location')
      await res.body?.cancel().catch(() => {})
      if (!next) throw new LinkError('The website redirected without an address')
      if (hop >= MAX_REDIRECTS) throw new LinkError('The website redirected too many times')
      url = checkUrl(new URL(next, url).toString())
      continue
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      throw new LinkError(`The website answered ${res.status}`)
    }
    const declared = Number(res.headers.get('content-length') ?? '0')
    if (declared > maxBytes) {
      await res.body?.cancel().catch(() => {})
      throw new LinkError('The page is larger than 10 MB')
    }
    const reader = res.body?.getReader()
    const parts: Uint8Array[] = []
    let total = 0
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.length
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          throw new LinkError('The page is larger than 10 MB')
        }
        parts.push(value)
      }
    }
    const bytes = new Uint8Array(new ArrayBuffer(total))
    let off = 0
    for (const p of parts) { bytes.set(p, off); off += p.length }
    return { url: url.toString(), contentType: (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase(), bytes }
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', copy: '©', reg: '®', sect: '§', para: '¶', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' }

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** Readable text from an HTML page: title plus body text, scripts and navigation removed. */
export function htmlToText(html: string): { title: string | null; text: string } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|head|nav|footer|form)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|ul|ol|h[1-6]|tr|table|blockquote|pre|header|main)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<h([1-6])\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
  const text = decodeEntities(body)
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { title: title ? decodeEntities(title).replace(/\s+/g, ' ').trim().slice(0, 300) || null : null, text }
}

export type LinkKind = 'html' | 'text' | 'pdf' | 'docx'
export function linkKind(contentType: string, url: string): LinkKind | null {
  const path = new URL(url).pathname.toLowerCase()
  if (contentType === 'application/pdf' || (contentType === 'application/octet-stream' && path.endsWith('.pdf'))) return 'pdf'
  if (contentType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || (contentType === 'application/octet-stream' && path.endsWith('.docx'))) return 'docx'
  if (contentType === 'text/html' || contentType === 'application/xhtml+xml') return 'html'
  if (contentType === 'text/plain' || contentType === 'text/markdown' || contentType === 'text/csv') return 'text'
  if (!contentType) return path.endsWith('.pdf') ? 'pdf' : path.endsWith('.docx') ? 'docx' : 'html'
  return null
}
