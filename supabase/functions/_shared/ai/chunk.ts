// Deterministic page-aware text chunker for legal documents.
// Pure TypeScript: runs identically in Deno Edge Functions and Node tests.

export type PageText = {
  page: number | null
  text: string
}

export type DocumentChunkDraft = {
  chunkIndex: number
  content: string
  tokenCount: number
  pageFrom: number | null
  pageTo: number | null
}

export function estimateTokenCount(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return Math.max(1, Math.ceil(trimmed.length / 4))
}

function splitLongUnit(text: string, maxChars: number): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return []
  if (normalized.length <= maxChars) return [normalized]

  const sentences = normalized.split(/(?<=[.!?])\s+/)
  const out: string[] = []
  let buf = ''

  for (const s of sentences) {
    if (!buf) {
      if (s.length <= maxChars) {
        buf = s
      } else {
        // Hard-wrap an exceptionally long sentence on word boundaries.
        const words = s.split(/\s+/)
        let wBuf = ''
        for (const w of words) {
          if (wBuf && wBuf.length + 1 + w.length > maxChars) {
            out.push(wBuf)
            wBuf = w
          } else {
            wBuf = wBuf ? `${wBuf} ${w}` : w
          }
        }
        if (wBuf) buf = wBuf
      }
      continue
    }
    if (buf.length + 1 + s.length <= maxChars) {
      buf = `${buf} ${s}`
    } else {
      out.push(buf)
      buf = s.length <= maxChars ? s : ''
      if (!buf) {
        for (const piece of splitLongUnit(s, maxChars)) {
          out.push(piece)
        }
      }
    }
  }
  if (buf) out.push(buf)
  return out
}

export function chunkPages(
  pages: PageText[],
  opts?: { maxChars?: number; overlapChars?: number },
): DocumentChunkDraft[] {
  const maxChars = Math.max(200, opts?.maxChars ?? 900)
  const overlapChars = Math.max(0, Math.min(opts?.overlapChars ?? 150, Math.floor(maxChars / 2)))

  const units: Array<{ page: number | null; text: string }> = []
  for (const p of pages) {
    const cleaned = p.text.replace(/\r\n/g, '\n').trim()
    if (!cleaned) continue
    const paragraphs = cleaned.split(/\n{2,}/)
    for (const para of paragraphs) {
      for (const piece of splitLongUnit(para, maxChars)) {
        units.push({ page: p.page, text: piece })
      }
    }
  }

  if (units.length === 0) return []

  const chunks: DocumentChunkDraft[] = []
  let buf = ''
  let pageFrom: number | null = null
  let pageTo: number | null = null

  const flush = () => {
    const content = buf.trim()
    if (!content) return
    chunks.push({
      chunkIndex: chunks.length,
      content,
      tokenCount: estimateTokenCount(content),
      pageFrom,
      pageTo,
    })
  }

  for (const u of units) {
    if (!buf) {
      buf = u.text
      pageFrom = u.page
      pageTo = u.page
      continue
    }

    if (buf.length + 2 + u.text.length <= maxChars) {
      buf = `${buf}\n\n${u.text}`
      if (u.page !== null) {
        pageFrom = pageFrom === null ? u.page : Math.min(pageFrom, u.page)
        pageTo = pageTo === null ? u.page : Math.max(pageTo, u.page)
      }
    } else {
      flush()
      const tail = overlapChars > 0 ? buf.slice(-overlapChars).trimStart() : ''
      const overlap = tail && tail.length + 2 + u.text.length <= maxChars ? `${tail}\n\n${u.text}` : u.text
      buf = overlap
      pageFrom = u.page
      pageTo = u.page
    }
  }
  flush()

  return chunks
}
