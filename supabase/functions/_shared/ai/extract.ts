// Document text + metadata extraction for PDF, DOCX, plain text, and scanned PDF/images.
import { Buffer } from 'node:buffer'
import mammoth from 'mammoth'
import { extractText } from 'unpdf'
import type { PageText } from './chunk.ts'

export type ExtractedMetadata = {
  method: 'text' | 'docx' | 'pdf' | 'claude_vision' | 'claude_pdf'
  pageCount: number
  charCount: number
  vins: string[]
  dates: string[]
  amounts: string[]
}

export type ExtractionResult = {
  pages: PageText[]
  metadata: ExtractedMetadata
}

export type VisionFallback = (args: {
  bytes: Uint8Array
  mimeType: string
  isPdf: boolean
}) => Promise<string>

const VIN_RE = /\b[A-HJ-NPR-Z0-9]{17}\b/g
const DATE_RE = /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})\b/g
const MONEY_RE = /\$\d{1,3}(?:,\d{3})*(?:\.\d{2})?/g

export function extractBasicEntities(fullText: string): Pick<ExtractedMetadata, 'vins' | 'dates' | 'amounts'> {
  const unique = (re: RegExp, limit: number) => [...new Set(fullText.match(re) ?? [])].slice(0, limit)
  return {
    vins: unique(VIN_RE, 10),
    dates: unique(DATE_RE, 25),
    amounts: unique(MONEY_RE, 25),
  }
}

function extOf(fileName?: string | null): string {
  const name = (fileName ?? '').toLowerCase().trim()
  const idx = name.lastIndexOf('.')
  return idx >= 0 ? name.slice(idx) : ''
}

export async function extractDocumentPages(input: {
  bytes: Uint8Array
  mimeType?: string | null
  fileName?: string | null
  fallbackVision?: VisionFallback
}): Promise<ExtractionResult> {
  const mime = (input.mimeType ?? '').toLowerCase().split(';')[0]?.trim() ?? ''
  const ext = extOf(input.fileName)

  // 1. Plain text / Markdown / CSV / JSON
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    ['.txt', '.md', '.csv', '.json', '.log'].includes(ext)
  ) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(input.bytes).trim()
    const entities = extractBasicEntities(text)
    return {
      pages: text ? [{ page: null, text }] : [],
      metadata: { method: 'text', pageCount: 1, charCount: text.length, ...entities },
    }
  }

  // 2. DOCX
  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx'
  ) {
    const res = await mammoth.extractRawText({ buffer: Buffer.from(input.bytes) })
    const text = (res.value ?? '').trim()
    const entities = extractBasicEntities(text)
    return {
      pages: text ? [{ page: null, text }] : [],
      metadata: { method: 'docx', pageCount: 1, charCount: text.length, ...entities },
    }
  }

  // 3. Images -> Claude Vision
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
    if (!input.fallbackVision) {
      throw new Error('Image OCR requires Claude vision support')
    }
    const imageMime = mime.startsWith('image/')
      ? mime
      : ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : ext === '.gif'
            ? 'image/gif'
            : 'image/jpeg'
    const text = (await input.fallbackVision({ bytes: input.bytes, mimeType: imageMime, isPdf: false })).trim()
    const entities = extractBasicEntities(text)
    return {
      pages: text ? [{ page: 1, text }] : [],
      metadata: { method: 'claude_vision', pageCount: 1, charCount: text.length, ...entities },
    }
  }

  // 4. PDF -> unpdf first, Claude PDF fallback if scanned / sparse
  if (mime === 'application/pdf' || ext === '.pdf') {
    const pdfRes = await extractText(new Uint8Array(input.bytes), { mergePages: false })
    const totalPages = Math.max(1, pdfRes.totalPages || pdfRes.text.length || 1)
    const rawPages: PageText[] = (pdfRes.text ?? [])
      .map((t, idx) => ({ page: idx + 1, text: (t ?? '').trim() }))
      .filter((p) => p.text.length > 0)

    const charCount = rawPages.reduce((sum, p) => sum + p.text.length, 0)
    // Scanned PDFs typically yield near-zero selectable text per page.
    if (charCount / totalPages < 40 && input.fallbackVision) {
      const visionText = (
        await input.fallbackVision({ bytes: input.bytes, mimeType: 'application/pdf', isPdf: true })
      ).trim()
      if (visionText) {
        const entities = extractBasicEntities(visionText)
        return {
          pages: [{ page: 1, text: visionText }],
          metadata: { method: 'claude_pdf', pageCount: totalPages, charCount: visionText.length, ...entities },
        }
      }
    }

    const combined = rawPages.map((p) => p.text).join('\n')
    const entities = extractBasicEntities(combined)
    return {
      pages: rawPages,
      metadata: { method: 'pdf', pageCount: totalPages, charCount, ...entities },
    }
  }

  throw new Error(`Unsupported document type (${mime || ext || 'unknown'})`)
}
