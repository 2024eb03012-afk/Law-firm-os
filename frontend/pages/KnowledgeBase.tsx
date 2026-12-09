// Company Knowledge Base: the firm's rules, policies, guidelines and reference
// material. Knowledge managers add PDF/DOCX/text files, written text or web
// links; every entry is indexed so the AI assistant and agents can cite it.
// Files are stored in the private firm-knowledge Supabase Storage bucket.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookMarked, FileText, Globe, Loader2, PenLine, CircleCheck, RefreshCw, Search, Trash2, Upload } from 'lucide-react'
import { Banner, EmptyState, ErrorBlock, FilterPills, LoadingBlock, PageHeader, StatStrip, StatusBadge } from '../components/ui-bits'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { Textarea } from '../lib/shadcn/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../lib/shadcn/tabs'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../lib/shadcn/dialog'
import { toast } from '../lib/shadcn/sonner'
import { useAuth } from '../auth/AuthProvider'
import { formatBytes, formatDateTime } from '../lib/domain'
import {
  KNOWLEDGE_CATEGORIES, knowledgeFileProblem, knowledgeService,
  type KnowledgeAccess, type KnowledgeCategory, type KnowledgeEntry,
} from '../services/knowledge.service'
import type { OrgRole } from '../types/database.types'
import { ConfirmDialog, type Confirmation } from './team/shared'

const SUBTITLE = 'Your firm’s rules, policies, guidelines and reference material. Everything here is read by the AI assistant and agents, which cite it in their answers.'

const AI_STATUS: Record<string, { label: string; tone: 'green' | 'amber' | 'red' | 'neutral' }> = {
  embedded: { label: 'Ready for AI', tone: 'green' },
  processing: { label: 'Processing', tone: 'amber' },
  queued: { label: 'Processing', tone: 'amber' },
  not_started: { label: 'Not processed', tone: 'neutral' },
  skipped: { label: 'No readable text', tone: 'amber' },
  failed: { label: 'Failed', tone: 'red' },
}
const SOURCE: Record<string, { label: string; icon: typeof FileText }> = {
  upload: { label: 'File', icon: FileText },
  manual: { label: 'Text', icon: PenLine },
  link: { label: 'Link', icon: Globe },
}

export default function KnowledgeBase() {
  const auth = useAuth()
  if (auth.status === 'disabled') {
    return (
      <div>
        <PageHeader title="Company Knowledge Base" subtitle={SUBTITLE} />
        <Banner icon={<BookMarked />} title="Pending configuration">The knowledge base is stored in Supabase, which is not configured in this environment.</Banner>
      </div>
    )
  }
  if (!auth.activeOrganization || !auth.activeMembership) {
    return <div><PageHeader title="Company Knowledge Base" /><Card><LoadingBlock rows={4} /></Card></div>
  }
  return <Workspace organizationId={auth.activeOrganization.id} role={auth.activeMembership.role as OrgRole} isOrgAdmin={auth.isOrgAdmin} />
}

function Workspace({ organizationId, role, isOrgAdmin }: { organizationId: string; role: OrgRole; isOrgAdmin: boolean }) {
  const [access, setAccess] = useState<KnowledgeAccess | null>(null)
  const [entries, setEntries] = useState<KnowledgeEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [category, setCategory] = useState<'all' | KnowledgeCategory>('all')
  const [query, setQuery] = useState('')
  const [viewing, setViewing] = useState<KnowledgeEntry | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const a = await knowledgeService.access(organizationId, role, isOrgAdmin)
    if (a.error !== null) { setError(a.error); setAccess({ view: false, manage: false }); return }
    setAccess(a.data)
    if (!a.data.view) { setEntries([]); return }
    const list = await knowledgeService.list(organizationId)
    setError(list.error)
    setEntries(list.data ?? [])
  }, [organizationId, role, isOrgAdmin])
  useEffect(() => { void reload() }, [reload])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (entries ?? []).filter((e) => (category === 'all' || e.category === category)
      && (!q || e.title.toLowerCase().includes(q) || (e.file_name ?? '').toLowerCase().includes(q) || (e.source_url ?? '').toLowerCase().includes(q)))
  }, [entries, category, query])

  if (!access || entries === null) return <div><PageHeader title="Company Knowledge Base" subtitle={SUBTITLE} /><Card><LoadingBlock rows={6} /></Card></div>
  if (!access.view) {
    return (
      <div>
        <PageHeader title="Company Knowledge Base" subtitle={SUBTITLE} />
        <ErrorBlock message={error} />
        <Card><EmptyState title="The knowledge base is not enabled for your role" hint="An administrator can give your role the “Read firm knowledge documents” permission under Team & Access." icon={<BookMarked />} /></Card>
      </div>
    )
  }

  const ready = entries.filter((e) => e.ingest_status === 'embedded').length
  const needsAttention = entries.filter((e) => e.ingest_status === 'failed' || e.ingest_status === 'skipped').length
  const counts = (c: KnowledgeCategory) => entries.filter((e) => e.category === c).length
  const filterOptions = [
    { value: 'all' as const, label: 'All', count: entries.length },
    ...KNOWLEDGE_CATEGORIES.filter((c) => counts(c) > 0).map((c) => ({ value: c, label: c, count: counts(c) })),
  ]

  const reprocess = async (e: KnowledgeEntry) => {
    setBusyId(e.id)
    const res = await knowledgeService.reprocess(e.id)
    setBusyId(null)
    if (res.error !== null) toast.error(res.error)
    else toast.success(res.data.status === 'embedded' ? `“${e.title}” is ready for AI` : `“${e.title}” has no readable text`)
    await reload()
  }

  return (
    <div>
      <PageHeader title="Company Knowledge Base" subtitle={SUBTITLE} />
      <ErrorBlock message={error} />
      <StatStrip
        className="mb-6 sm:grid-cols-3"
        items={[
          { label: 'Entries', value: entries.length, hint: `${entries.filter((e) => e.source === 'upload').length} files · ${entries.filter((e) => e.source === 'manual').length} texts · ${entries.filter((e) => e.source === 'link').length} links`, icon: <BookMarked /> },
          { label: 'Ready for AI', value: ready, hint: 'Indexed and searchable by the assistant and agents', icon: <CircleCheck /> },
          { label: 'Needs attention', value: needsAttention, hint: needsAttention ? 'Failed or no readable text' : 'Nothing to fix', icon: <RefreshCw /> },
        ]}
      />

      {access.manage ? <AddKnowledge organizationId={organizationId} onAdded={reload} /> : null}

      <section className="mt-8">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <FilterPills label="Filter by category" value={category} onChange={setCategory} options={filterOptions} />
          <div className="relative ml-auto w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
            <Input className="pl-9" placeholder="Search titles" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the knowledge base" />
          </div>
        </div>
        {visible.length === 0 ? (
          <Card><EmptyState
            title={entries.length === 0 ? 'The knowledge base is empty' : 'No entries match'}
            hint={entries.length === 0 ? (access.manage ? 'Add your firm’s rules, policies and guidelines above.' : 'A knowledge manager can add the firm’s rules, policies and guidelines.') : undefined}
            icon={<BookMarked />} /></Card>
        ) : (
          <Card className="divide-y divide-border">
            {visible.map((e) => {
              const src = SOURCE[e.source] ?? SOURCE.upload!
              const st = AI_STATUS[e.ingest_status] ?? AI_STATUS.not_started!
              const Icon = src.icon
              return (
                <div key={e.id} className="flex flex-wrap items-start gap-3 p-4">
                  <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary/50">
                    <Icon className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <button type="button" className="text-left text-sm font-medium text-foreground hover:underline" onClick={() => setViewing(e)}>{e.title}</button>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span>{e.category ?? 'Other'}</span>
                      <span>{src.label}{e.source === 'upload' && e.file_name ? ` · ${e.file_name}` : ''}</span>
                      {e.source === 'link' && e.source_url ? <span className="max-w-xs truncate">{new URL(e.source_url).hostname}</span> : null}
                      {e.size_bytes ? <span>{formatBytes(e.size_bytes)}</span> : null}
                      <span>Added {formatDateTime(e.created_at)}{e.author ? ` by ${e.author}` : ''}</span>
                    </div>
                    {e.ingest_error && e.ingest_status !== 'embedded' ? <p className="mt-1.5 text-xs text-destructive">{e.ingest_error}</p> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge label={st.label} tone={st.tone} />
                    {access.manage ? (
                      <>
                        <Button size="icon" variant="ghost" aria-label={`Process “${e.title}” again`} disabled={busyId !== null} onClick={() => reprocess(e)}>
                          {busyId === e.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" strokeWidth={1.5} />}
                        </Button>
                        <Button size="icon" variant="ghost" className="text-destructive" aria-label={`Remove “${e.title}”`} disabled={busyId !== null} onClick={() => setConfirmation({
                          title: `Remove “${e.title}”?`,
                          body: 'It is removed from the knowledge base, its stored file is deleted, and the AI stops using it.',
                          action: 'Remove', destructive: true,
                          run: async () => {
                            const res = await knowledgeService.remove(e)
                            if (res.error !== null) { toast.error(res.error); return false }
                            toast.success('Removed from the knowledge base')
                            await reload()
                            return true
                          },
                        })}><Trash2 className="h-4 w-4" strokeWidth={1.5} /></Button>
                      </>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </Card>
        )}
      </section>
      <EntryDialog entry={viewing} canEdit={access.manage} onClose={() => setViewing(null)} onSaved={reload} />
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </div>
  )
}

function CategorySelect({ value, onChange, id }: { value: KnowledgeCategory; onChange: (v: KnowledgeCategory) => void; id: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as KnowledgeCategory)}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>{KNOWLEDGE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
    </Select>
  )
}

function AddKnowledge({ organizationId, onAdded }: { organizationId: string; onAdded: () => Promise<void> }) {
  const [tab, setTab] = useState('file')
  const [category, setCategory] = useState<KnowledgeCategory>('Firm policies')
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [text, setText] = useState({ title: '', content: '' })
  const [link, setLink] = useState({ url: '', title: '' })
  const input = useRef<HTMLInputElement>(null)

  const done = (title: string, status: string) => {
    if (status === 'embedded') toast.success(`“${title}” added and ready for AI`)
    else if (status === 'skipped') toast.warning(`“${title}” was added, but no readable text was found in it`)
    else toast.warning(`“${title}” was added, but processing failed. Use “Process again” on it.`)
  }

  const uploadFiles = async () => {
    const problems = files.map(knowledgeFileProblem).filter((p): p is string => Boolean(p))
    if (problems.length) { toast.error(problems[0]!); return }
    setBusy(true)
    for (const f of files) {
      const res = await knowledgeService.addFile(organizationId, f, category)
      if (res.error !== null) toast.error(`${f.name}: ${res.error}`)
      else done(f.name, res.data.status)
    }
    setBusy(false)
    setFiles([])
    if (input.current) input.current.value = ''
    await onAdded()
  }

  const saveText = async () => {
    setBusy(true)
    const res = await knowledgeService.addText(organizationId, { title: text.title, category, content: text.content })
    setBusy(false)
    if (res.error !== null) { toast.error(res.error); return }
    done(text.title, res.data.status)
    setText({ title: '', content: '' })
    await onAdded()
  }

  const saveLink = async () => {
    setBusy(true)
    const res = await knowledgeService.addLink(organizationId, { url: link.url, title: link.title, category })
    setBusy(false)
    if (res.error !== null) { toast.error(res.error); return }
    done(res.data.title, res.data.status)
    setLink({ url: '', title: '' })
    await onAdded()
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Add to the knowledge base</CardTitle>
        <p className="text-[13px] text-muted-foreground">Files are kept in private Supabase Storage. Each entry is read, split into passages and indexed so the AI can find and cite it.</p>
      </CardHeader>
      <CardContent>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="file" className="gap-2"><Upload className="h-4 w-4" strokeWidth={1.5} /> Upload files</TabsTrigger>
            <TabsTrigger value="text" className="gap-2"><PenLine className="h-4 w-4" strokeWidth={1.5} /> Write text</TabsTrigger>
            <TabsTrigger value="link" className="gap-2"><Globe className="h-4 w-4" strokeWidth={1.5} /> Add a link</TabsTrigger>
          </TabsList>

          <div className="mt-4 grid gap-1.5 sm:max-w-xs">
            <Label htmlFor="kb-category">Category</Label>
            <CategorySelect id="kb-category" value={category} onChange={setCategory} />
          </div>

          <TabsContent value="file" className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="kb-files">Files</Label>
              <Input id="kb-files" ref={input} type="file" multiple accept=".pdf,.docx,.txt,.md,.csv" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
              <p className="text-xs text-muted-foreground">PDF, DOCX, TXT, MD or CSV, up to 25 MB each. Scanned PDFs are read with OCR. Save old .doc files as .docx first.</p>
            </div>
            {files.length ? <ul className="space-y-1 text-xs text-body-foreground">{files.map((f) => <li key={f.name}>{f.name} · {formatBytes(f.size)}{knowledgeFileProblem(f) ? <span className="text-destructive"> · {knowledgeFileProblem(f)}</span> : null}</li>)}</ul> : null}
            <Button onClick={uploadFiles} disabled={busy || files.length === 0}>{busy ? <Loader2 className="animate-spin" /> : <Upload />} {files.length > 1 ? `Upload ${files.length} files` : 'Upload'}</Button>
          </TabsContent>

          <TabsContent value="text" className="mt-4 space-y-3">
            <div className="space-y-1.5"><Label htmlFor="kb-title">Title</Label><Input id="kb-title" maxLength={300} placeholder="Client intake checklist" value={text.title} onChange={(e) => setText({ ...text, title: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="kb-text">Text</Label><Textarea id="kb-text" rows={8} placeholder="Write the rule, policy or guideline…" value={text.content} onChange={(e) => setText({ ...text, content: e.target.value })} /></div>
            <Button onClick={saveText} disabled={busy || !text.title.trim() || text.content.trim().length < 20}>{busy ? <Loader2 className="animate-spin" /> : <PenLine />} Save text</Button>
          </TabsContent>

          <TabsContent value="link" className="mt-4 space-y-3">
            <div className="space-y-1.5"><Label htmlFor="kb-url">Link</Label><Input id="kb-url" type="url" placeholder="https://" value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="kb-link-title">Title (optional)</Label><Input id="kb-link-title" maxLength={300} placeholder="Taken from the page when left empty" value={link.title} onChange={(e) => setLink({ ...link, title: e.target.value })} /></div>
            <p className="text-xs text-muted-foreground">A copy of the page (or the PDF/DOCX it points to) is saved as it is today. Pages that need a sign-in cannot be read. Add the link again to refresh it.</p>
            <Button onClick={saveLink} disabled={busy || !/^https?:\/\/\S+\.\S+/.test(link.url.trim())}>{busy ? <Loader2 className="animate-spin" /> : <Globe />} Add link</Button>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  )
}

function EntryDialog({ entry, canEdit, onClose, onSaved }: { entry: KnowledgeEntry | null; canEdit: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const [content, setContent] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ title: string; category: KnowledgeCategory; content: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setContent(null)
    setDraft(null)
    if (entry && entry.source !== 'upload') {
      void knowledgeService.text(entry.id).then((r) => setContent(r.data ?? ''))
    }
  }, [entry])

  if (!entry) return null
  const openFile = async () => {
    if (!entry.storage_path) return
    const res = await knowledgeService.fileUrl(entry.storage_path)
    if (res.error !== null) { toast.error(res.error); return }
    window.open(res.data, '_blank', 'noopener,noreferrer')
  }
  const save = async () => {
    if (!draft) return
    setBusy(true)
    const res = await knowledgeService.updateText(entry.id, draft)
    setBusy(false)
    if (res.error !== null) { toast.error(res.error); return }
    toast.success('Saved and processed again')
    await onSaved()
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{entry.title}</DialogTitle>
          <DialogDescription>{entry.category ?? 'Other'} · {SOURCE[entry.source]?.label ?? 'File'} · added {formatDateTime(entry.created_at)}</DialogDescription>
        </DialogHeader>
        {entry.source === 'upload' ? (
          <div className="space-y-2 text-[13px] text-body-foreground">
            <p>{entry.file_name} · {formatBytes(entry.size_bytes)}{entry.page_count ? ` · ${entry.page_count} pages` : ''}</p>
            <Button variant="outline" onClick={openFile}><FileText /> Open file</Button>
            <p className="text-xs text-muted-foreground">Opens a private link that expires after 5 minutes.</p>
          </div>
        ) : draft ? (
          <div className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="kb-edit-title">Title</Label><Input id="kb-edit-title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="kb-edit-cat">Category</Label><CategorySelect id="kb-edit-cat" value={draft.category} onChange={(c) => setDraft({ ...draft, category: c })} /></div>
            <div className="space-y-1.5"><Label htmlFor="kb-edit-text">Text</Label><Textarea id="kb-edit-text" rows={12} value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} /></div>
          </div>
        ) : (
          <div className="space-y-2">
            {entry.source === 'link' && entry.source_url ? (
              <a href={entry.source_url} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-[13px] text-primary underline">{entry.source_url}</a>
            ) : null}
            <div className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-secondary/40 p-3 text-[13px] leading-5 text-body-foreground">
              {content === null ? 'Loading…' : content || 'No text stored.'}
            </div>
          </div>
        )}
        <DialogFooter>
          {canEdit && entry.source === 'manual' && !draft && content !== null ? (
            <Button variant="outline" onClick={() => setDraft({ title: entry.title, category: (KNOWLEDGE_CATEGORIES as readonly string[]).includes(entry.category ?? '') ? entry.category as KnowledgeCategory : 'Other', content })}><PenLine /> Edit</Button>
          ) : null}
          {draft ? <Button onClick={save} disabled={busy || !draft.title.trim() || draft.content.trim().length < 20}>{busy ? <Loader2 className="animate-spin" /> : null} Save</Button> : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
