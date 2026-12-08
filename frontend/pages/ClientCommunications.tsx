// Client Communications: history, AI email assistant, and approval-gated drafts.
import { useEffect, useState } from 'react'
import { Mail, ShieldCheck, Inbox, Hourglass, MailOpen } from 'lucide-react'
import { ScalesMark } from '../components/KnightMark'
import type { ColumnDef } from '@tanstack/react-table'
import { Button } from '../lib/shadcn/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../lib/shadcn/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { Textarea } from '../lib/shadcn/textarea'
import { toast } from '../lib/shadcn/sonner'
import { DataTable } from '../components/DataTable'
import { PageHeader, StatusBadge, approvalTone, DemoNotice, StatStrip } from '../components/ui-bits'
import { useListCommunications, useCreateCommunication } from '../hooks/backend/comms'
import { useListCases } from '../hooks/backend/cases'
import type { CommunicationRow, CaseListResult, CaseListRow } from '../lib/api-types'
import { formatDateTime, titleize } from '../lib/domain'

const EMAIL_TASKS = [
  { value: 'Request missing documents', label: 'Request missing documents' },
  { value: 'Case status update', label: 'Case status update' },
  { value: 'Meeting confirmation', label: 'Meeting confirmation' },
  { value: 'Follow-up message', label: 'Follow-up message' },
]

export default function ClientCommunications() {
  const comms = useListCommunications({ cachePolicy: 'stale-while-revalidate' })
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })
  const create = useCreateCommunication()

  const [open, setOpen] = useState(false)
  const [caseId, setCaseId] = useState('')
  const [task, setTask] = useState(EMAIL_TASKS[0]!.value)
  const [subject, setSubject] = useState('')
  const [preview, setPreview] = useState<{ subject: string; body: string; status: string; simulated: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => comms.trigger({})
  useEffect(() => {
    load()
    cases.trigger({ pageSize: 50 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const rows = ((comms.data as { rows?: CommunicationRow[] } | null)?.rows ?? []) as CommunicationRow[]
  const caseRows = ((cases.data as CaseListResult | null)?.rows ?? []) as CaseListRow[]

  const draft = async () => {
    if (!caseId) { toast.error('Select a case'); return }
    setBusy(true)
    const res = await create.trigger({ caseId: Number(caseId), task, subject: subject || undefined, submitForApproval: false })
    setBusy(false)
    if (res.error) { toast.error(String(res.error)); return }
    setPreview({ subject: String(res.subject), body: String(res.body), status: String(res.status), simulated: true })
    load()
  }

  const draftAndSubmit = async () => {
    if (!caseId) { toast.error('Select a case'); return }
    setBusy(true)
    const res = await create.trigger({ caseId: Number(caseId), task, subject: subject || undefined, submitForApproval: true })
    setBusy(false)
    if (res.error) { toast.error(String(res.error)); return }
    setPreview({ subject: String(res.subject), body: String(res.body), status: String(res.status), simulated: true })
    toast.success('Draft created and submitted to the Approval Center')
    load()
  }

  const columns: ColumnDef<CommunicationRow, unknown>[] = [
    { accessorKey: 'subject', header: 'Subject', cell: ({ row }) => (
      <div className="max-w-xs">
        <div className="truncate text-sm font-medium">{row.original.subject}</div>
        <div className="truncate text-xs text-muted-foreground">{row.original.body}</div>
      </div>
    ) },
    { accessorKey: 'client_name', header: 'Client' },
    { accessorKey: 'case_number', header: 'Case', cell: ({ row }) => <span className="text-xs font-semibold text-foreground">{row.original.case_number}</span> },
    { accessorKey: 'direction', header: 'Direction', cell: ({ row }) => <StatusBadge label={row.original.direction === 'inbound' ? 'Inbound' : 'Outbound'} tone={row.original.direction === 'inbound' ? 'slate' : 'blue'} /> },
    { accessorKey: 'status', header: 'Status', cell: ({ row }) => <StatusBadge label={titleize(row.original.status)} tone={approvalTone(row.original.status)} /> },
    { accessorKey: 'ai_generated', header: 'AI', cell: ({ row }) => (row.original.ai_generated ? <StatusBadge label="AI draft" tone="blue" /> : <span className="text-xs text-muted-foreground">—</span>) },
    { accessorKey: 'created_at', header: 'Date', cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{formatDateTime(getValue() as string)}</span> },
  ]

  return (
    <div>
      <PageHeader
        title="Client Communications"
        subtitle="Communication history and the AI Email Assistant. Outbound sending is disabled in the demo — every message is simulated and approval-gated."
        actions={<Button onClick={() => { setPreview(null); setOpen(true) }}><Mail className="h-4 w-4" /> New email draft</Button>}
      />
      <DemoNotice>
        Demo mode: no real emails are sent. Drafts marked "pending approval" wait in the Approval Center until an attorney decides. Simulated email records only.
      </DemoNotice>

      <StatStrip
        className="mb-6 sm:grid-cols-2 xl:grid-cols-4"
        items={[
          { label: 'Messages', value: rows.length, hint: 'All recorded communications', icon: <Inbox /> },
          { label: 'Awaiting approval', value: rows.filter((r) => r.status === 'pending_approval').length, hint: 'AI drafts pending attorney review', icon: <Hourglass /> },
          { label: 'AI-drafted', value: rows.filter((r) => r.ai_generated).length, hint: 'Created by communication agents', icon: <ScalesMark /> },
          { label: 'Inbound', value: rows.filter((r) => r.direction === 'inbound').length, hint: 'Received from clients', icon: <MailOpen /> },
        ]}
      />

      <DataTable columns={columns} data={rows} searchPlaceholder="Search subjects or clients" pageSize={10} emptyTitle="No communications" />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-popover max-w-lg">
          <DialogHeader>
            <DialogTitle>AI Email Assistant</DialogTitle>
            <DialogDescription>The agent drafts from the selected case's permitted records. Drafts are never sent automatically.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label>Case *</Label>
              <Select value={caseId} onValueChange={setCaseId}>
                <SelectTrigger><SelectValue placeholder="Select a case" /></SelectTrigger>
                <SelectContent>
                  {caseRows.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.case_number} — {r.client_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Email task</Label>
              <Select value={task} onValueChange={setTask}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{EMAIL_TASKS.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="emailSubject">Subject override (optional)</Label>
              <Input id="emailSubject" value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
            {preview ? (
              <div className="rounded-md border border-border bg-sidebar p-3">
                <div className="mb-1 flex items-center gap-2 text-xs font-medium">
                  {preview.subject}
                  <StatusBadge label={titleize(preview.status)} tone={approvalTone(preview.status)} />
                </div>
                <Textarea value={preview.body} onChange={(e) => setPreview({ ...preview, body: e.target.value })} rows={10} className="text-xs" />
              </div>
            ) : null}
          </div>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Close</Button>
            <Button variant="outline" onClick={draft} disabled={busy}>{busy ? 'Drafting…' : 'Generate draft'}</Button>
            <Button onClick={draftAndSubmit} disabled={busy}><ShieldCheck className="h-4 w-4" /> Draft & submit for approval</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
