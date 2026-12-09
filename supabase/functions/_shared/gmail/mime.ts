// Recipient parsing and RFC 5322 / MIME message building for Gmail.
// Plain addresses only (no display names), so a comma or quote can never
// smuggle in another recipient, and no header value may contain a line break.

const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/
export const MAX_RECIPIENTS = 50
export const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024

export class MessageError extends Error {}

export function parseAddressList(raw: string | null | undefined, label = 'Recipient'): string[] {
  const parts = (raw ?? '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean)
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of parts) {
    if (p.length > 254 || !ADDRESS.test(p)) throw new MessageError(`${label} "${p.slice(0, 80)}" is not a valid email address`)
    const k = p.toLowerCase()
    if (!seen.has(k)) { seen.add(k); out.push(p) }
  }
  return out
}

export type Recipients = { to: string[]; cc: string[]; bcc: string[] }

export function parseRecipients(p: { to?: string | null; cc?: string | null; bcc?: string | null }): Recipients {
  const r = { to: parseAddressList(p.to, 'To'), cc: parseAddressList(p.cc, 'Cc'), bcc: parseAddressList(p.bcc, 'Bcc') }
  if (r.to.length === 0) throw new MessageError('Add at least one recipient')
  if (r.to.length + r.cc.length + r.bcc.length > MAX_RECIPIENTS) throw new MessageError(`At most ${MAX_RECIPIENTS} recipients in total`)
  return r
}

function noBreaks(v: string, label: string): string {
  if (/[\r\n]/.test(v)) throw new MessageError(`${label} cannot contain line breaks`)
  return v
}

function b64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function wrap76(s: string): string {
  return s.replace(/.{1,76}/g, '$&\r\n')
}

/** RFC 2047 encoded-word for non-ASCII header text (kept within line limits). */
export function encodeHeader(v: string): string {
  if (/^[\x20-\x7e]*$/.test(v)) return v
  const words: string[] = []
  let chunk = ''
  for (const ch of v) {
    if (new TextEncoder().encode(chunk + ch).length > 45) { words.push(chunk); chunk = '' }
    chunk += ch
  }
  if (chunk) words.push(chunk)
  return words.map((w) => `=?UTF-8?B?${b64(new TextEncoder().encode(w))}?=`).join('\r\n ')
}

/** RFC 2231 file name parameter. */
function fileParam(name: string, param: 'name' | 'filename'): string {
  const safe = name.replace(/[\r\n"\\]/g, '_').slice(0, 200) || 'attachment'
  if (/^[\x20-\x7e]*$/.test(safe)) return `${param}="${safe}"`
  return `${param}*=UTF-8''${encodeURIComponent(safe).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`
}

export type Attachment = { fileName: string; mimeType: string | null; bytes: Uint8Array }

export function buildMessage(p: {
  from: string
  recipients: Recipients
  subject: string
  body: string
  attachments?: Attachment[]
  reference?: string
  boundary?: string
}): Uint8Array<ArrayBuffer> {
  const from = parseAddressList(p.from, 'From')
  if (from.length !== 1) throw new MessageError('The sender address is not valid')
  const subject = noBreaks(p.subject.trim(), 'Subject')
  if (!subject) throw new MessageError('Add a subject')
  const attachments = p.attachments ?? []
  const total = attachments.reduce((n, a) => n + a.bytes.length, 0)
  if (total > MAX_ATTACHMENT_BYTES) throw new MessageError('Attachments are limited to 18 MB in total')

  const headers = [
    `From: ${from[0]}`,
    `To: ${p.recipients.to.join(', ')}`,
    ...(p.recipients.cc.length ? [`Cc: ${p.recipients.cc.join(', ')}`] : []),
    // Gmail delivers to Bcc and removes the header from what recipients receive.
    ...(p.recipients.bcc.length ? [`Bcc: ${p.recipients.bcc.join(', ')}`] : []),
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0',
    ...(p.reference ? [`X-LawFirm-OS-Reference: ${noBreaks(p.reference, 'Reference').replace(/[^A-Za-z0-9-]/g, '')}`] : []),
  ]
  const text = wrap76(b64(new TextEncoder().encode(p.body.replace(/\r?\n/g, '\r\n'))))
  const textPart = ['Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', text].join('\r\n')

  let out: string
  if (attachments.length === 0) {
    out = [...headers, textPart].join('\r\n')
  } else {
    const boundary = p.boundary ?? `lfos-${crypto.randomUUID()}`
    const parts = [textPart, ...attachments.map((a) => [
      `Content-Type: ${/^[\w.+-]+\/[\w.+-]+$/.test(a.mimeType ?? '') ? a.mimeType : 'application/octet-stream'}; ${fileParam(a.fileName, 'name')}`,
      `Content-Disposition: attachment; ${fileParam(a.fileName, 'filename')}`,
      'Content-Transfer-Encoding: base64',
      '',
      wrap76(b64(a.bytes)),
    ].join('\r\n'))]
    out = [
      ...headers,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      ...parts.map((part) => `--${boundary}\r\n${part}`),
      `--${boundary}--`,
      '',
    ].join('\r\n')
  }
  return new TextEncoder().encode(out)
}
