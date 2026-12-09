// Records tabs for the case workspace: Documents, Evidence Timeline, Tasks.
import { useState } from 'react'
import { Card, CardContent } from '../../lib/shadcn/card'
import { Button } from '../../lib/shadcn/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../../lib/shadcn/dialog'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../lib/shadcn/select'
import { Badge } from '../../lib/shadcn/badge'
import { toast } from '../../lib/shadcn/sonner'
import { StatusBadge, docStatusTone, priorityTone, EmptyState } from '../../components/ui-bits'
import { DOC_STATUS_LABELS, PRIORITY_LABELS, formatBytes, formatDate, titleize } from '../../lib/domain'
import type { CaseDetail, DocumentRow, Id } from '../../lib/api-types'
import { useCreateDocument, useUpdateDocument } from '../../hooks/backend/documents'
import { useCreateTask, useUpdateTask } from '../../hooks/backend/tasks'
import { LIVE_DATA } from '../../lib/live'
import { Info } from 'lucide-react'

function PhaseNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 items-start gap-3 rounded-lg border border-border bg-secondary/60 px-4 py-3 text-[13px] leading-5 text-body-foreground">
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
      <p>{children}</p>
    </div>
  )
}

const CATEGORIES = ['Repair Orders', 'Purchase Agreements', 'Warranty Documents', 'Client Correspondence', 'Inspection Reports', 'Evidence Photos', 'Other']

export function DocumentsTab({ detail, onChanged }: { detail: CaseDetail; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [category, setCategory] = useState('Other')
  const [file, setFile] = useState<File | null>(null)
  const [busyId, setBusyId] = useState<Id | null>(null)
  const fileMeta = file ? { name: file.name, size: file.size } : null
  const createDoc = useCreateDocument()
  const updateDoc = useUpdateDocument()

  const upload = async () => {
    const finalName = name.trim() || fileMeta?.name
    if (!finalName) {
      toast.error('Choose a file or enter a document name')
      return
    }
    if (LIVE_DATA && !file) {
      toast.error('Choose a file to upload')
      return
    }
    const res = await createDoc.trigger({ caseId: detail.case.id, name: finalName, category, fileSize: fileMeta?.size, ...(LIVE_DATA ? { file } : {}) })
    if (res.error) {
      toast.error(String(res.error))
      return
    }
    toast.success(LIVE_DATA ? (res.ingestNote ? String(res.ingestNote) : 'Uploaded and indexed for AI search') : 'Document uploaded — processing simulated (demo)')
    setOpen(false)
    setName(''); setCategory('Other'); setFile(null)
    onChanged()
  }

  const act = async (docId: Id, action: string) => {
    setBusyId(docId)
    if (LIVE_DATA && action !== 'reprocess') toast.info('Claude is reading the document. This usually takes about a minute.')
    const res = await updateDoc.trigger({ documentId: docId, action })
    setBusyId(null)
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(LIVE_DATA ? (action === 'reprocess' ? 'Text extraction finished' : 'Extraction saved to the document') : 'Processing step completed (simulated in demo)')
    onChanged()
  }

  const setReview = async (docId: Id, status: string) => {
    const res = await updateDoc.trigger({ documentId: docId, action: 'set_review_status', reviewStatus: status })
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(`Review status set to ${titleize(status)}`)
    onChanged()
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-end gap-3">
        {LIVE_DATA ? (
          <PhaseNote>Files are stored privately on this matter. Process indexes the text so Claude can read and cite it; Extract details runs the document agent and saves dates, parties and amounts for review.</PhaseNote>
        ) : null}
        <Button size="sm" onClick={() => setOpen(true)}>Upload document</Button>
      </div>
      {detail.documents.length === 0 ? (
        <EmptyState title="No documents yet" hint="Upload repair orders, agreements, and evidence for this case." />
      ) : (
        <div className="grid gap-2">
          {detail.documents.map((d: DocumentRow) => (
            <Card key={d.id}>
              <CardContent className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">{d.name}</span>
                    <Badge variant="outline" className="text-xs text-muted-foreground">{d.doc_type.toUpperCase()}</Badge>
                    <StatusBadge label={DOC_STATUS_LABELS[d.processing_status] ?? titleize(d.processing_status)} tone={docStatusTone(d.processing_status)} />
                    {d.review_status === 'flagged' ? <StatusBadge label="Flagged" tone="red" /> : d.review_status === 'reviewed' ? <StatusBadge label="Reviewed" tone="green" /> : null}
                  </div>
                  {d.extracted_info ? <p className="mt-1 text-xs text-muted-foreground">{d.extracted_info}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" className="h-7 text-xs" disabled={busyId === d.id} onClick={() => act(d.id, 'reprocess')}>Process</Button>
                  {LIVE_DATA && d.processing_status === 'processed' ? (
                    <Button variant="outline" size="sm" className="h-7 text-xs" disabled={busyId === d.id} onClick={() => act(d.id, 'summarize')}>
                      {busyId === d.id ? 'Reading…' : 'Extract details'}
                    </Button>
                  ) : null}
                  <Select value={d.review_status} onValueChange={(v) => setReview(d.id, v)}>
                    <SelectTrigger className="h-7 w-28 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {['pending', 'reviewed', 'flagged'].map((s) => <SelectItem key={s} value={s}>{titleize(s)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="text-right text-xs text-muted-foreground">
                  <div>{d.category}</div>
                  <div>{formatDate(d.upload_date)} · {formatBytes(d.file_size)}</div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-popover max-w-md">
          <DialogHeader>
            <DialogTitle>Upload document</DialogTitle>
            <DialogDescription>{LIVE_DATA ? 'The file is stored privately on this matter and its text is indexed for AI search.' : 'Demo upload: the file name and type are recorded and processing is simulated. File contents are not persisted.'}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="docfile">File</Label>
              <Input
                id="docfile" type="file" accept=".pdf,.docx,.txt,.csv,image/*"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="file:text-primary"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="docname">Document name</Label>
              <Input id="docname" value={name} onChange={(e) => setName(e.target.value)} placeholder={fileMeta?.name ?? 'e.g. Repair Order 9500.pdf'} />
            </div>
            <div className="grid gap-2">
              <Label>Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={upload} disabled={createDoc.loading}>{createDoc.loading ? 'Uploading…' : 'Upload'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

const EVENT_TONES: Record<string, 'blue' | 'red' | 'amber' | 'slate' | 'green' | 'neutral'> = {
  purchase: 'blue', defect_reported: 'red', repair_attempt: 'amber', correspondence: 'slate',
  inspection: 'green', evidence: 'blue', intake: 'neutral', analysis: 'slate', filing: 'red', other: 'neutral',
}

export function EvidenceTimelineTab({ detail }: { detail: CaseDetail }) {
  if (detail.events.length === 0) {
    return <EmptyState title="No timeline events" hint="Evidence timeline events appear here as they are recorded." />
  }
  return (
    <div className="relative ml-3 space-y-4 border-l border-border pl-6">
      {detail.events.map((e) => (
        <div key={e.id} className="relative">
          <span className="absolute -left-[31px] top-1 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary" />
          <div className="rounded-md border border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge label={titleize(e.event_type)} tone={EVENT_TONES[e.event_type] ?? 'neutral'} />
              <span className="text-sm font-medium">{e.title}</span>
              <span className="ml-auto text-xs text-muted-foreground">{formatDate(e.event_date)}</span>
            </div>
            {e.description ? <p className="mt-1 text-xs text-muted-foreground">{e.description}</p> : null}
            <p className="mt-1 text-xs text-muted-foreground">Source: {e.source ?? '—'}</p>
          </div>
        </div>
      ))}
    </div>
  )
}

export function TasksTab({ detail, onChanged }: { detail: CaseDetail; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [assigned, setAssigned] = useState('')
  const [priority, setPriority] = useState('medium')
  const [dueDate, setDueDate] = useState('')
  const createTask = useCreateTask()
  const updateTask = useUpdateTask()

  const submit = async () => {
    if (!title.trim()) { toast.error('Task title is required'); return }
    const res = await createTask.trigger({ caseId: detail.case.id, title, assignedTo: assigned || undefined, priority, dueDate: dueDate || undefined })
    if (res.error) { toast.error(String(res.error)); return }
    toast.success('Task created')
    setOpen(false); setTitle(''); setAssigned(''); setDueDate('')
    onChanged()
  }

  const setStatus = async (taskId: Id, status: string) => {
    const res = await updateTask.trigger({ taskId, status })
    if (res.error) { toast.error(String(res.error)); return }
    onChanged()
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setOpen(true)}>Add task</Button>
      </div>
      {detail.tasks.length === 0 ? <EmptyState title="No tasks" hint="Tasks track follow-ups for this case." /> : (
        <div className="grid gap-2">
          {detail.tasks.map((t) => (
            <Card key={t.id}>
              <CardContent className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className={`text-sm font-medium ${t.status === 'done' ? 'text-muted-foreground line-through' : ''}`}>{t.title}</div>
                  {t.description ? <p className="mt-0.5 text-xs text-muted-foreground">{t.description}</p> : null}
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{t.assigned_to ?? 'Unassigned'}</span>
                    <span>· due {formatDate(t.due_date)}</span>
                    <span>· created by {t.created_by}</span>
                  </div>
                </div>
                <StatusBadge label={PRIORITY_LABELS[t.priority] ?? t.priority} tone={priorityTone(t.priority)} />
                <StatusBadge label={titleize(t.status)} tone={t.status === 'done' ? 'green' : t.status === 'blocked' ? 'red' : t.status === 'in_progress' ? 'blue' : 'neutral'} />
                <Select value={t.status} onValueChange={(v) => setStatus(t.id, v)}>
                  <SelectTrigger className="h-8 w-32 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['open', 'in_progress', 'done', 'blocked'].map((s) => <SelectItem key={s} value={s}>{titleize(s)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-popover max-w-md">
          <DialogHeader>
            <DialogTitle>Add task</DialogTitle>
            <DialogDescription>Creates a follow-up task on this case.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="taskTitle">Title *</Label>
              <Input id="taskTitle" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="taskAssigned">Assign to</Label>
                {detail.assignees ? (
                  <Select value={assigned || 'none'} onValueChange={(v) => setAssigned(v === 'none' ? '' : v)}>
                    <SelectTrigger id="taskAssigned"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Unassigned</SelectItem>
                      {detail.assignees.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input id="taskAssigned" value={assigned} onChange={(e) => setAssigned(e.target.value)} placeholder="Team member" />
                )}
              </div>
              <div className="grid gap-2">
                <Label>Priority</Label>
                <Select value={priority} onValueChange={setPriority}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{['high', 'medium', 'low'].map((p) => <SelectItem key={p} value={p}>{PRIORITY_LABELS[p]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="taskDue">Due date</Label>
              <Input id="taskDue" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={submit} disabled={createTask.loading}>Create task</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
