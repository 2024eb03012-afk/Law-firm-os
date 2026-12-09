// Company Knowledge Base: the firm's rules, policies, guidelines and reference
// material, added as files (PDF, DOCX, text), written text or web links.
//
// Entries are `documents` rows with kind 'knowledge' and no case. Files live
// in the private `firm-knowledge` Supabase Storage bucket under
// {organization_id}/. After saving, ingest-document extracts the text, splits
// it into chunks and embeds them, which is what lets the AI (chat, agents and
// MCP tools) search the knowledge base. Reading needs knowledge.view; adding
// and removing need knowledge.manage. The database and storage enforce both.
import { supabase } from '../lib/supabase'
import type { OrgRole, Tables } from '../types/database.types'
import type { ServiceResult } from './supabase.service'
import { documentService } from './document.service'
import { friendlyError, functionError } from './team.service'

export const KNOWLEDGE_BUCKET = 'firm-knowledge'
export const KNOWLEDGE_CATEGORIES = ['Laws & regulations', 'Firm policies', 'Guidelines', 'Templates & forms', 'Practice notes', 'Other'] as const
export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number]
export const MAX_KNOWLEDGE_FILE_BYTES = 25 * 1024 * 1024
export const KNOWLEDGE_FILE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
}

export type KnowledgeEntry = Pick<Tables<'documents'>,
  'id' | 'title' | 'category' | 'source' | 'source_url' | 'file_name' | 'mime_type' | 'size_bytes' | 'storage_path' |
  'ingest_status' | 'ingest_error' | 'page_count' | 'created_at' | 'updated_at' | 'created_by'> & { author: string | null }
export type KnowledgeAccess = { view: boolean; manage: boolean }

const COLUMNS = 'id, title, category, source, source_url, file_name, mime_type, size_bytes, storage_path, ingest_status, ingest_error, page_count, created_at, updated_at, created_by'
const NOT_CONFIGURED = 'Supabase is not configured for this environment'
const ok = <T>(data: T): ServiceResult<T> => ({ data, error: null })
const fail = <T>(error: unknown): ServiceResult<T> => ({ data: null, error: friendlyError(error) })

function fileExtension(name: string): string {
  return (name.split('.').pop() ?? '').toLowerCase()
}

/** Why a file cannot be added, or null. Old .doc files must be saved as .docx first. */
export function knowledgeFileProblem(file: File): string | null {
  const ext = fileExtension(file.name)
  if (ext === 'doc') return `${file.name}: old Word (.doc) files cannot be read. Save it as .docx and upload again.`
  if (!KNOWLEDGE_FILE_TYPES[ext]) return `${file.name}: only PDF, DOCX, TXT, MD and CSV files can be added`
  if (file.size === 0) return `${file.name} is empty`
  if (file.size > MAX_KNOWLEDGE_FILE_BYTES) return `${file.name} is larger than 25 MB`
  return null
}

function knowledgePath(organizationId: string, fileName: string): string {
  const base = fileName.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').replace(/^\.+/, '') || 'document'
  return `${organizationId}/${crypto.randomUUID()}-${base.slice(0, 120)}`
}

/** Extract, chunk and embed one entry so the AI can use it. */
async function process(documentId: string): Promise<ServiceResult<{ status: string }>> {
  const res = await documentService.ingestDocument(documentId)
  if (res.error !== null) return fail(res.error)
  return ok({ status: res.data.ingestStatus })
}

export const knowledgeService = {
  async access(organizationId: string, role: OrgRole, isOrgAdmin: boolean): Promise<ServiceResult<KnowledgeAccess>> {
    if (isOrgAdmin) return ok({ view: true, manage: true })
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('role_permissions').select('permission')
      .eq('organization_id', organizationId).eq('role', role).in('permission', ['knowledge.view', 'knowledge.manage'])
    if (error) return fail(error)
    const held = new Set((data ?? []).map((r) => r.permission))
    return ok({ view: held.has('knowledge.view') || held.has('knowledge.manage'), manage: held.has('knowledge.manage') })
  },

  async list(organizationId: string): Promise<ServiceResult<KnowledgeEntry[]>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('documents').select(COLUMNS)
      .eq('organization_id', organizationId).eq('kind', 'knowledge').is('case_id', null)
      .order('created_at', { ascending: false }).limit(500)
    if (error) return fail(error)
    const rows = data ?? []
    const ids = [...new Set(rows.map((r) => r.created_by).filter((v): v is string => Boolean(v)))]
    const names = new Map<string, string>()
    if (ids.length) {
      const { data: people } = await supabase.from('profiles').select('id, full_name, email').in('id', ids)
      for (const p of people ?? []) names.set(p.id, p.full_name || p.email || 'Team member')
    }
    return ok(rows.map((r) => ({ ...r, author: r.created_by ? names.get(r.created_by) ?? 'Team member' : null })))
  },

  /** The stored text of a written or linked entry (files are opened with fileUrl). */
  async text(id: string): Promise<ServiceResult<string>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('documents').select('content').eq('id', id).maybeSingle()
    return error ? fail(error) : ok(data?.content ?? '')
  },

  /** A 5-minute signed link for an authorized reader. Never a public URL. */
  async fileUrl(path: string): Promise<ServiceResult<string>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.storage.from(KNOWLEDGE_BUCKET).createSignedUrl(path, 300)
    return error || !data ? fail(error ?? 'No link') : ok(data.signedUrl)
  },

  async addFile(organizationId: string, file: File, category: KnowledgeCategory, title?: string): Promise<ServiceResult<{ id: string; status: string }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const problem = knowledgeFileProblem(file)
    if (problem) return fail(problem)
    const mime = KNOWLEDGE_FILE_TYPES[fileExtension(file.name)]!
    const path = knowledgePath(organizationId, file.name)
    const up = await supabase.storage.from(KNOWLEDGE_BUCKET).upload(path, file, { upsert: false, contentType: mime })
    if (up.error) return fail(up.error)
    const { data, error } = await supabase.from('documents').insert({
      organization_id: organizationId, case_id: null, kind: 'knowledge', source: 'upload', category,
      title: (title?.trim() || file.name.replace(/\.[^.]+$/, '')).slice(0, 300), file_name: file.name.slice(0, 255),
      mime_type: mime, size_bytes: file.size, storage_bucket: KNOWLEDGE_BUCKET, storage_path: path, status: 'uploaded',
    }).select('id').single()
    if (error || !data) {
      await supabase.storage.from(KNOWLEDGE_BUCKET).remove([path])
      return fail(error ?? 'The file could not be saved')
    }
    const processed = await process(data.id)
    return ok({ id: data.id, status: processed.data?.status ?? 'failed' })
  },

  async addText(organizationId: string, p: { title: string; category: KnowledgeCategory; content: string }): Promise<ServiceResult<{ id: string; status: string }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('documents').insert({
      organization_id: organizationId, case_id: null, kind: 'knowledge', source: 'manual', category: p.category,
      title: p.title.trim().slice(0, 300), content: p.content.trim(), mime_type: 'text/plain',
      size_bytes: new TextEncoder().encode(p.content).length, status: 'uploaded',
    }).select('id').single()
    if (error || !data) return fail(error ?? 'The text could not be saved')
    const processed = await process(data.id)
    return ok({ id: data.id, status: processed.data?.status ?? 'failed' })
  },

  async addLink(organizationId: string, p: { url: string; title?: string; category: KnowledgeCategory }): Promise<ServiceResult<{ id: string; status: string; title: string }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.functions.invoke('knowledge-import-url', {
      body: { organizationId, url: p.url.trim(), title: p.title?.trim() || undefined, category: p.category },
    })
    if (error) return fail(await functionError(error))
    const saved = data as { documentId: string; title: string }
    const processed = await process(saved.documentId)
    return ok({ id: saved.documentId, status: processed.data?.status ?? 'failed', title: saved.title })
  },

  /** Edit a written entry's text and process it again. */
  async updateText(id: string, p: { title: string; category: KnowledgeCategory; content: string }): Promise<ServiceResult<{ status: string }>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { error } = await supabase.from('documents').update({
      title: p.title.trim().slice(0, 300), category: p.category, content: p.content.trim(),
      size_bytes: new TextEncoder().encode(p.content).length,
    }).eq('id', id)
    if (error) return fail(error)
    return process(id)
  },

  async setCategory(id: string, category: KnowledgeCategory): Promise<ServiceResult<null>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { error } = await supabase.from('documents').update({ category }).eq('id', id)
    return error ? fail(error) : ok(null)
  },

  reprocess: process,

  /** Removes the entry, its AI index and its stored file. */
  async remove(entry: KnowledgeEntry): Promise<ServiceResult<null>> {
    if (!supabase) return fail(NOT_CONFIGURED)
    const { data, error } = await supabase.from('documents').delete().eq('id', entry.id).select('id')
    if (error) return fail(error)
    if (!data?.length) return fail('You do not have permission to remove this entry')
    if (entry.storage_path) await supabase.storage.from(KNOWLEDGE_BUCKET).remove([entry.storage_path])
    return ok(null)
  },
}
