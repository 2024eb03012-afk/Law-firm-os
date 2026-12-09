// Document Intelligence: upload, classify, extract, review, and manage documents.
// Demo mode simulates extraction; live mode stores the file, indexes its text
// and runs the document agent.
import { useSearchParams } from 'react-router-dom'
import { useEffect, useState } from 'react'
import {
  Upload, RefreshCw, CalendarDays, Users, Type, FileText, CheckCheck, MoreHorizontal, Files, FileCheck2, FileWarning, FolderTree,
  FileImage, FileSpreadsheet, File as FileIcon, Wrench, FileSignature, ShieldCheck, Mail, ClipboardList, Camera, Folder,
} from 'lucide-react'
import type { ColumnDef } from '@tanstack/react-table'
import { Button } from '../lib/shadcn/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../lib/shadcn/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { toast } from '../lib/shadcn/sonner'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../lib/shadcn/dropdown-menu'
import { DataTable } from '../components/DataTable'
import { PageHeader, StatusBadge, docStatusTone, DemoNotice, StatStrip, FilterPills, IconTile } from '../components/ui-bits'
import { useListDocuments, useCreateDocument, useUpdateDocument } from '../hooks/backend/documents'
import { useListCases } from '../hooks/backend/cases'
import type { Id, DocumentRow, CaseListResult, CaseListRow } from '../lib/api-types'
import { DOC_STATUS_LABELS, formatBytes, formatDate, titleize } from '../lib/domain'
import { LIVE_DATA, asId } from '../lib/live'

const CATEGORY_ICONS: Record<string, typeof Folder> = {
  'Repair Orders': Wrench,
  'Purchase Agreements': FileSignature,
  'Warranty Documents': ShieldCheck,
  'Client Correspondence': Mail,
  'Inspection Reports': ClipboardList,
  'Evidence Photos': Camera,
}

function fileIconFor(docType: string) {
  const t = docType.toLowerCase()
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'image'].includes(t)) return FileImage
  if (['csv', 'xlsx', 'xls'].includes(t)) return FileSpreadsheet
  if (['pdf', 'docx', 'doc', 'txt'].includes(t)) return FileText
  return FileIcon
}

type Quick = 'all' | 'processed' | 'attention'
const needsAttention = (r: DocumentRow) => r.processing_status === 'needs_review' || r.review_status !== 'reviewed'

const CATEGORIES = ['Repair Orders', 'Purchase Agreements', 'Warranty Documents', 'Client Correspondence', 'Inspection Reports', 'Evidence Photos', 'Other']

export default function DocumentIntelligence() {
  const docs = useListDocuments({ cachePolicy: 'stale-while-revalidate' })
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })
  const createDoc = useCreateDocument()
  const updateDoc = useUpdateDocument()

  const [status, setStatus] = useState('all')
  const [category, setCategory] = useState('all')
  const [searchParams] = useSearchParams()
  const [uploadOpen, setUploadOpen] = useState(searchParams.get('upload') === '1')
  const [caseId, setCaseId] = useState('')
  const [name, setName] = useState('')
  const [cat, setCat] = useState('Other')
  const [file, setFile] = useState<File | null>(null)
  const fileMeta = file ? { name: file.name, size: file.size } : null
  const [busyId, setBusyId] = useState<Id | null>(null)
  const [quick, setQuick] = useState<Quick>('all')

  const load = () => docs.trigger({ status: status === 'all' ? undefined : status, category: category === 'all' ? undefined : category })
  useEffect(() => {
    load()
    cases.trigger({ pageSize: 50 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { load() /* eslint-disable-line react-hooks/exhaustive-deps */ }, [status, category])

  const rows = ((docs.data as { rows?: DocumentRow[] } | null)?.rows ?? []) as DocumentRow[]
  const caseRows = ((cases.data as CaseListResult | null)?.rows ?? []) as CaseListRow[]

  const upload = async () => {
    const finalName = name.trim() || fileMeta?.name
    if (!caseId) { toast.error('Select a case'); return }
    if (!finalName) { toast.error('Choose a file or enter a name'); return }
    if (LIVE_DATA && !file) { toast.error('Choose a file to upload'); return }
    const res = await createDoc.trigger({ caseId: asId(caseId), name: finalName, category: cat, fileSize: fileMeta?.size, ...(LIVE_DATA ? { file } : {}) })
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(LIVE_DATA ? (res.ingestNote ? String(res.ingestNote) : 'Uploaded and indexed for AI search') : 'Upload registered — extraction simulated for the demo')
    setUploadOpen(false); setCaseId(''); setName(''); setCat('Other'); setFile(null)
    load()
  }

  const runAction = async (docId: Id, action: string) => {
    setBusyId(docId)
    if (LIVE_DATA && action !== 'reprocess') toast.info('Claude is reading the document. This usually takes about a minute.')
    const res = await updateDoc.trigger({ documentId: docId, action })
    setBusyId(null)
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(LIVE_DATA ? (action === 'reprocess' ? 'Text extraction finished' : 'Extraction saved to the document') : `${titleize(action)} complete (simulated)`)
    load()
  }

  const runReview = async (docId: Id, reviewStatus: string) => {
    setBusyId(docId)
    const res = await updateDoc.trigger({ documentId: docId, action: 'set_review_status', reviewStatus })
    setBusyId(null)
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(`Review status set to ${titleize(reviewStatus)}`)
    load()
  }

  const columns: ColumnDef<DocumentRow, unknown>[] = [
    { accessorKey: 'name', header: 'Document name', cell: ({ row }) => {
      const Icon = fileIconFor(row.original.doc_type)
      return (
        <div className="flex items-center gap-3">
          <IconTile tone="neutral" className="h-9 w-9 [&_svg]:h-4 [&_svg]:w-4"><Icon /></IconTile>
          <div className="min-w-0">
            <div className="max-w-32 truncate text-[13px] font-medium text-foreground" title={row.original.name}>{row.original.name}</div>
            <div className="text-xs text-muted-foreground">{row.original.doc_type.toUpperCase()} · {formatBytes(row.original.file_size)}</div>
          </div>
        </div>
      )
    } },
    { accessorKey: 'case_number', header: 'Case ID', cell: ({ row }) => <span className="whitespace-nowrap text-[13px] font-semibold text-foreground">{row.original.case_number}</span> },
    { accessorKey: 'category', header: 'Category', cell: ({ getValue }) => {
      const value = getValue() as string
      const Icon = CATEGORY_ICONS[value] ?? Folder
      return (
        <span className="inline-flex max-w-[150px] items-start gap-1.5 whitespace-normal rounded-md border border-border bg-secondary/70 px-2 py-1 text-xs leading-4 text-body-foreground">
          <Icon className="mt-px h-3.5 w-3.5 shrink-0 text-gold-ink" strokeWidth={1.5} /> {value}
        </span>
      )
    } },
    { accessorKey: 'upload_date', header: 'Uploaded', cell: ({ getValue }) => <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{formatDate(getValue() as string)}</span> },
    { accessorKey: 'processing_status', header: 'Status', cell: ({ row }) => <StatusBadge label={DOC_STATUS_LABELS[row.original.processing_status] ?? titleize(row.original.processing_status)} tone={docStatusTone(row.original.processing_status)} /> },
    { accessorKey: 'extracted_info', header: 'Extracted information', enableSorting: false, cell: ({ row }) => <span className="line-clamp-2 block min-w-36 max-w-[188px] whitespace-normal text-xs leading-[18px] text-muted-foreground">{row.original.extracted_info ?? '—'}</span> },
    { accessorKey: 'review_status', header: 'Review', cell: ({ row }) => (
      <StatusBadge label={titleize(row.original.review_status)} tone={row.original.review_status === 'reviewed' ? 'green' : row.original.review_status === 'flagged' ? 'red' : 'neutral'} />
    ) },
    { id: 'actions', header: 'Actions', enableSorting: false, cell: ({ row }) => {
      const busy = busyId === row.original.id
      const actions = [
        { key: 'reprocess', label: 'Process', icon: RefreshCw },
        { key: 'summarize', label: 'Summarize', icon: FileText },
      ]
      const moreActions = [
        { key: 'extract_dates', label: 'Extract dates', icon: CalendarDays },
        { key: 'extract_entities', label: 'Extract entities', icon: Users },
        { key: 'classify', label: 'Classify', icon: Type },
      ]
      const needsReview = row.original.review_status !== 'reviewed'
      return (
        <div className="flex items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-lg border border-border bg-card shadow-sheet" role="group" aria-label={`Actions for ${row.original.name}`}>
            {actions.map((a, i) => (
              <button
                key={a.key}
                type="button"
                title={a.label}
                aria-label={a.label}
                disabled={busy}
                onClick={() => runAction(row.original.id, a.key)}
                className={`flex h-8 w-8 items-center justify-center text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-45 ${i > 0 ? 'border-l border-border' : ''}`}
              >
                <a.icon className="h-4 w-4" strokeWidth={1.5} />
              </button>
            ))}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" aria-label={`More actions for ${row.original.name}`}>
              <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {moreActions.map((a) => (
                <DropdownMenuItem key={a.key} disabled={busy} onSelect={() => runAction(row.original.id, a.key)}>
                  <a.icon /> {a.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={busy || !needsReview} onSelect={() => runReview(row.original.id, 'reviewed')}>
                <CheckCheck /> {needsReview ? 'Mark reviewed' : 'Already reviewed'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )
    } },
  ]

  const processedCount = rows.filter((r) => r.processing_status === 'processed').length
  const needsReview = rows.filter(needsAttention).length
  const visible = quick === 'all' ? rows : quick === 'processed' ? rows.filter((r) => r.processing_status === 'processed') : rows.filter(needsAttention)

  return (
    <div>
      <PageHeader
        title="Document Intelligence"
        art
        subtitle={LIVE_DATA ? 'Upload, classify, and extract information from case documents. Files are stored privately and indexed so Claude can read and cite them.' : 'Upload, classify, and extract information from case documents. Extraction steps are clearly labeled simulations until a document AI service is connected.'}
        actions={<Button onClick={() => setUploadOpen(true)}><Upload className="h-4 w-4" /> Upload document</Button>}
      />
      {LIVE_DATA ? (
        <DemoNotice title="How processing works">
          Files are stored in private storage with no public links. Process extracts and indexes the text of PDF, DOCX, TXT and CSV files; Claude reads images and scanned PDFs. A file with no readable text is marked Needs Review. Summarize, Extract and Classify run the document agent once and save its summary, dates, parties and amounts to the document. AI extraction is a starting point for review, not a finding.
        </DemoNotice>
      ) : (
        <DemoNotice>
          Supported demo types: PDF, DOCX, TXT, CSV, images. No OCR or extraction service is connected in this demo, so all extraction results are simulated and labeled as such. File contents are not persisted.
        </DemoNotice>
      )}

      <StatStrip
        className="mb-6 sm:grid-cols-2 xl:grid-cols-4"
        items={[
          { label: 'Documents', value: rows.length, hint: 'In current filter', icon: <Files /> },
          { label: 'Processed', value: processedCount, hint: LIVE_DATA ? 'Text indexed for AI search' : 'Extraction complete (simulated)', icon: <FileCheck2 /> },
          { label: 'Needs attention', value: needsReview, hint: 'Needs review or unreviewed', icon: <FileWarning />, emphasis: needsReview > 0 },
          { label: 'Categories', value: CATEGORIES.length, hint: 'Supported groupings', icon: <FolderTree /> },
        ]}
      />

      <FilterPills
        className="mb-4"
        label="Quick filter"
        value={quick}
        onChange={setQuick}
        options={[
          { value: 'all', label: 'All', count: rows.length },
          { value: 'processed', label: 'Processed', count: processedCount },
          { value: 'attention', label: 'Needs attention', count: needsReview },
        ]}
      />

      <DataTable
        columns={columns} data={visible} searchPlaceholder="Search documents" pageSize={10} emptyTitle="No documents" emptyHint="Upload a document to get started."
        toolbar={
          <>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-44"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {Object.keys(DOC_STATUS_LABELS).map((s) => <SelectItem key={s} value={s}>{DOC_STATUS_LABELS[s]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="w-52"><SelectValue placeholder="Category" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
          </>
        }
      />

      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="bg-popover max-w-md">
          <DialogHeader>
            <DialogTitle>Upload document</DialogTitle>
            <DialogDescription>{LIVE_DATA ? 'The file is stored privately on the matter and its text is indexed for AI search.' : 'Demo mode: the file name, type, and size are recorded; processing is simulated.'}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="uploadCase">Case *</Label>
              <Select value={caseId} onValueChange={setCaseId}>
                <SelectTrigger><SelectValue placeholder="Select a case" /></SelectTrigger>
                <SelectContent>
                  {caseRows.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.case_number} — {r.client_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="uploadFile">File</Label>
              <Input id="uploadFile" type="file" accept=".pdf,.docx,.txt,.csv,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="file:text-primary" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="uploadName">Document name</Label>
              <Input id="uploadName" value={name} onChange={(e) => setName(e.target.value)} placeholder={fileMeta?.name ?? 'Document name'} />
            </div>
            <div className="grid gap-2">
              <Label>Category</Label>
              <Select value={cat} onValueChange={setCat}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUploadOpen(false)}>Cancel</Button>
            <Button onClick={upload} disabled={createDoc.loading}><CheckCheck className="h-4 w-4" /> {createDoc.loading ? 'Uploading…' : 'Upload & process'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
