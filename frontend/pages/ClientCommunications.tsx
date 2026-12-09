// Client Communications: history, side-by-side Email Inbox History (Supabase), AI email assistant, and approval-gated Gmail sending.
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Hourglass,
  Inbox,
  Mail,
  MailOpen,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { ScalesMark } from '../components/KnightMark'
import type { ColumnDef } from '@tanstack/react-table'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../lib/shadcn/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { Textarea } from '../lib/shadcn/textarea'
import { toast } from '../lib/shadcn/sonner'
import { DataTable } from '../components/DataTable'
import { Banner, DemoNotice, IconTile, PageHeader, StatStrip, StatusBadge, approvalTone } from '../components/ui-bits'
import { GmailComposeDialog } from '../components/GmailCaseEmails'
import { useAuth } from '../auth/AuthProvider'
import { gmailService, type EmailLog } from '../services/gmail.service'
import { recordInboundEmail } from '../services/ai-pages.service'
import { useListCommunications, useCreateCommunication } from '../hooks/backend/comms'
import { useListCases } from '../hooks/backend/cases'
import type { CommunicationRow, CaseListResult, CaseListRow } from '../lib/api-types'
import { formatBytes, formatDateTime, titleize } from '../lib/domain'
import { formatHistoryTime } from '../lib/chat-history'
import {
  filterEmailInbox,
  formatInboxParty,
  isInboundEmail,
  summarizeInboxCounts,
  type InboxFilter,
} from '../lib/email-inbox'
import { LIVE_DATA, asId } from '../lib/live'

const EMAIL_TASKS = [
  { value: 'Request missing documents', label: 'Request missing documents' },
  { value: 'Case status update', label: 'Case status update' },
  { value: 'Meeting confirmation', label: 'Meeting confirmation' },
  { value: 'Follow-up message', label: 'Follow-up message' },
]

export default function ClientCommunications() {
  const auth = useAuth()
  const organizationId = auth.activeOrganization?.id ?? ''
  const comms = useListCommunications({ cachePolicy: 'stale-while-revalidate' })
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })
  const create = useCreateCommunication()

  const [open, setOpen] = useState(false)
  const [gmailPickOpen, setGmailPickOpen] = useState(false)
  const [gmailCaseId, setGmailCaseId] = useState('')
  const [gmailConnected, setGmailConnected] = useState(false)
  const [gmailAddress, setGmailAddress] = useState<string | null>(null)
  const [caseId, setCaseId] = useState('')
  const [task, setTask] = useState(EMAIL_TASKS[0]!.value)
  const [subject, setSubject] = useState('')
  const [preview, setPreview] = useState<{ subject: string; body: string; status: string; simulated: boolean; to?: string | null; gaps?: string[] } | null>(null)
  const [busy, setBusy] = useState(false)

  // Side-panel Email Inbox History state
  const [inboxFilter, setInboxFilter] = useState<InboxFilter>('all')
  const [inboxSearch, setInboxSearch] = useState('')
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null)
  const [emailLogs, setEmailLogs] = useState<EmailLog[]>([])
  const [refreshingInbox, setRefreshingInbox] = useState(false)

  // Log inbound client email modal (stored directly in Supabase public.communications)
  const [inboundOpen, setInboundOpen] = useState(false)
  const [inboundCaseId, setInboundCaseId] = useState('')
  const [inboundFrom, setInboundFrom] = useState('')
  const [inboundSubject, setInboundSubject] = useState('')
  const [inboundBody, setInboundBody] = useState('')
  const [savingInbound, setSavingInbound] = useState(false)

  const loadInboxLogs = useCallback(async () => {
    if (!LIVE_DATA || !organizationId) return
    const res = await gmailService.logs(organizationId)
    if (res.data) setEmailLogs(res.data)
  }, [organizationId])

  const load = useCallback(async () => {
    setRefreshingInbox(true)
    await Promise.all([comms.trigger({}), loadInboxLogs()])
    setRefreshingInbox(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadInboxLogs])

  useEffect(() => {
    void load()
    cases.trigger({ pageSize: 50 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!LIVE_DATA || !organizationId || !auth.user?.id) return
    void gmailService.connection(organizationId, auth.user.id).then((res) => {
      setGmailConnected(res.data?.status === 'connected')
      setGmailAddress(res.data?.email_address ?? null)
    })
  }, [organizationId, auth.user?.id])

  const rows = ((comms.data as { rows?: CommunicationRow[] } | null)?.rows ?? []) as CommunicationRow[]
  const caseRows = ((cases.data as CaseListResult | null)?.rows ?? []) as CaseListRow[]

  // Poll automatically while any email is queued or actively sending through Gmail.
  const hasInFlightEmail = useMemo(
    () => rows.some((r) => r.status === 'approved' || r.status === 'sending'),
    [rows],
  )
  useEffect(() => {
    if (!LIVE_DATA || !hasInFlightEmail) return
    const timer = window.setInterval(() => {
      void load()
    }, 8000)
    return () => window.clearInterval(timer)
  }, [hasInFlightEmail, load])

  const inboxCounts = useMemo(() => summarizeInboxCounts(rows), [rows])
  const inboxItems = useMemo(
    () => filterEmailInbox(rows, inboxFilter, inboxSearch),
    [rows, inboxFilter, inboxSearch],
  )
  const selectedEmail = useMemo(
    () => rows.find((r) => String(r.id) === selectedEmailId) ?? null,
    [rows, selectedEmailId],
  )
  const selectedLogs = useMemo(
    () => (selectedEmail ? emailLogs.filter((l) => l.communication_id === String(selectedEmail.id)) : []),
    [emailLogs, selectedEmail],
  )

  const draft = async () => {
    if (!caseId) { toast.error('Select a case'); return }
    setBusy(true)
    const res = await create.trigger({ caseId: asId(caseId), task, subject: subject || undefined, submitForApproval: false })
    setBusy(false)
    if (res.error) { toast.error(String(res.error)); return }
    setPreview({ subject: String(res.subject), body: String(res.body), status: String(res.status), simulated: !LIVE_DATA, to: LIVE_DATA ? ((res.toAddress as string | null | undefined) ?? null) : undefined, gaps: Array.isArray(res.gaps) ? (res.gaps as string[]) : [] })
    if (res.communicationId) setSelectedEmailId(String(res.communicationId))
    void load()
  }

  const draftAndSubmit = async () => {
    if (!caseId) { toast.error('Select a case'); return }
    setBusy(true)
    const res = await create.trigger({ caseId: asId(caseId), task, subject: subject || undefined, submitForApproval: true })
    setBusy(false)
    if (res.error) { toast.error(String(res.error)); return }
    setPreview({ subject: String(res.subject), body: String(res.body), status: String(res.status), simulated: !LIVE_DATA, to: LIVE_DATA ? ((res.toAddress as string | null | undefined) ?? null) : undefined, gaps: Array.isArray(res.gaps) ? (res.gaps as string[]) : [] })
    if (res.communicationId) setSelectedEmailId(String(res.communicationId))
    toast.success('Draft created and submitted to the Approval Center')
    void load()
  }

  const saveInbound = async () => {
    if (!LIVE_DATA) {
      toast.info('Logging inbound replies into Supabase requires live Supabase mode.')
      return
    }
    setSavingInbound(true)
    const res = await recordInboundEmail({
      caseId: inboundCaseId,
      fromAddress: inboundFrom,
      toAddress: gmailAddress ?? undefined,
      subject: inboundSubject,
      body: inboundBody,
    })
    setSavingInbound(false)
    if ('error' in res) {
      toast.error(res.error)
      return
    }
    toast.success('Inbound email saved to Supabase inbox history')
    setInboundOpen(false)
    setInboundFrom('')
    setInboundSubject('')
    setInboundBody('')
    setSelectedEmailId(res.id)
    setInboxFilter('all')
    void load()
  }

  const columns: ColumnDef<CommunicationRow, unknown>[] = [
    {
      accessorKey: 'subject',
      header: 'Subject',
      cell: ({ row }) => {
        const isSelected = String(row.original.id) === selectedEmailId
        return (
          <button
            type="button"
            onClick={() => setSelectedEmailId(String(row.original.id))}
            className={`max-w-xs text-left focus-visible:outline-none ${isSelected ? 'text-primary' : ''}`}
          >
            <div className="truncate text-sm font-medium hover:underline">
              {row.original.subject || '(No subject)'}
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {formatInboxParty(row.original)}
            </div>
          </button>
        )
      },
    },
    { accessorKey: 'client_name', header: 'Client' },
    { accessorKey: 'case_number', header: 'Case', cell: ({ row }) => <span className="text-xs font-semibold text-foreground">{row.original.case_number}</span> },
    { accessorKey: 'direction', header: 'Direction', cell: ({ row }) => <StatusBadge label={row.original.direction === 'inbound' ? 'Inbound' : 'Outbound'} tone={row.original.direction === 'inbound' ? 'slate' : 'blue'} /> },
    { accessorKey: 'status', header: 'Status', cell: ({ row }) => <StatusBadge label={titleize(row.original.status)} tone={approvalTone(row.original.status)} /> },
    { accessorKey: 'ai_generated', header: 'Source', cell: ({ row }) => (
      row.original.send_via === 'gmail'
        ? <StatusBadge label="Gmail" tone="blue" />
        : row.original.ai_generated
          ? <StatusBadge label="AI draft" tone="blue" />
          : <span className="text-xs text-muted-foreground">—</span>
    ) },
    { accessorKey: 'created_at', header: 'Date', cell: ({ row }) => <span className="text-xs text-muted-foreground">{formatDateTime(row.original.sent_at ?? row.original.created_at)}</span> },
  ]

  return (
    <div>
      <PageHeader
        title="Client Communications"
        subtitle={LIVE_DATA ? 'Communication history, side-by-side Supabase Email Inbox History, Gmail outbound sending, and the AI Email Assistant.' : 'Communication history and the AI Email Assistant. Outbound sending is disabled in the demo — every message is simulated and approval-gated.'}
        actions={
          <div className="flex flex-wrap gap-2">
            {LIVE_DATA && organizationId ? (
              <Button variant="outline" onClick={() => setGmailPickOpen(true)}>
                <Send className="h-4 w-4" /> Compose Gmail email
              </Button>
            ) : null}
            <Button onClick={() => { setPreview(null); setOpen(true) }}><Mail className="h-4 w-4" /> New email draft</Button>
          </div>
        }
      />
      {LIVE_DATA ? (
        <DemoNotice title="Approval-gated Gmail sending">
          {gmailConnected
            ? `Your Gmail account (${gmailAddress ?? 'connected'}) is connected. Every draft, queued send, sent email, and delivery log is persisted in Supabase and appears in the Email Inbox History panel.`
            : (
              <>
                Connect your Gmail under <Link to="/integrations?tab=gmail" className="font-medium underline">Integrations → Gmail</Link> to send approved client emails from your own mailbox.
              </>
            )}
        </DemoNotice>
      ) : (
        <DemoNotice>
          Demo mode: no real emails are sent. Drafts marked "pending approval" wait in the Approval Center until an attorney decides. Simulated email records only.
        </DemoNotice>
      )}

      <StatStrip
        className="mb-6 sm:grid-cols-2 xl:grid-cols-4"
        items={[
          { label: 'Messages', value: rows.length, hint: 'All recorded communications', icon: <Inbox /> },
          { label: 'Sent emails', value: inboxCounts.sent, hint: 'Delivered and logged in Supabase', icon: <Send /> },
          { label: 'Awaiting approval', value: rows.filter((r) => r.status === 'pending_approval').length, hint: 'Drafts pending attorney review', icon: <Hourglass /> },
          { label: 'Inbound received', value: inboxCounts.received, hint: 'Client replies stored in Supabase', icon: <MailOpen /> },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0">
          <DataTable columns={columns} data={rows} searchPlaceholder="Search subjects, emails, or clients" pageSize={10} emptyTitle="No communications" />
        </div>

        {/* Side-by-side Email Inbox History backed by Supabase public.communications + email_logs */}
        <Card className="flex flex-col lg:h-[72vh] lg:min-h-[560px]">
          <CardHeader className="shrink-0 space-y-3 pb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <IconTile tone="dark" className="h-9 w-9 [&_svg]:h-4 [&_svg]:w-4">
                  <Inbox />
                </IconTile>
                <div>
                  <CardTitle>Email inbox history</CardTitle>
                  <p className="text-[11px] text-muted-foreground">
                    {LIVE_DATA ? 'Stored in Supabase · live delivery state' : 'Local demo inbox'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {LIVE_DATA ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => setInboundOpen(true)}
                  >
                    <Plus className="h-3.5 w-3.5" /> Log reply
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  aria-label="Refresh email inbox history"
                  disabled={refreshingInbox}
                  onClick={() => void load()}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingInbox ? 'animate-spin' : ''}`} />
                </Button>
              </div>
            </div>

            {selectedEmail ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 w-fit gap-1.5 text-xs"
                onClick={() => setSelectedEmailId(null)}
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to inbox ({inboxItems.length})
              </Button>
            ) : (
              <>
                <div className="grid grid-cols-4 gap-1 rounded-lg bg-secondary p-1 text-[11px]">
                  {([
                    { id: 'all', label: `All (${inboxCounts.all})` },
                    { id: 'sent', label: `Sent (${inboxCounts.sent})` },
                    { id: 'outbox', label: `Queue (${inboxCounts.outbox})` },
                    { id: 'received', label: `Inbox (${inboxCounts.received})` },
                  ] as const).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setInboxFilter(tab.id)}
                      className={`truncate rounded-md px-1.5 py-1 font-medium transition-colors ${
                        inboxFilter === tab.id
                          ? 'bg-card text-foreground shadow-sheet'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={inboxSearch}
                    onChange={(e) => setInboxSearch(e.target.value)}
                    placeholder="Filter by email address, subject, ID…"
                    aria-label="Filter email inbox history"
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              </>
            )}
          </CardHeader>

          <CardContent className="min-h-0 flex-1 overflow-y-auto pt-0">
            {selectedEmail ? (
              <div className="space-y-3 pb-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge label={titleize(selectedEmail.status)} tone={approvalTone(selectedEmail.status)} />
                  <StatusBadge
                    label={isInboundEmail(selectedEmail) ? 'Inbound' : 'Outbound'}
                    tone={isInboundEmail(selectedEmail) ? 'slate' : 'blue'}
                  />
                  {selectedEmail.send_via === 'gmail' ? <StatusBadge label="Gmail" tone="blue" /> : null}
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    {selectedEmail.subject || '(No subject)'}
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {selectedEmail.case_number ? `${selectedEmail.case_number} · ` : ''}
                    {selectedEmail.client_name}
                  </p>
                </div>

                <div className="space-y-1 rounded-lg border border-border bg-secondary/40 p-2.5 text-xs">
                  {selectedEmail.from_address ? (
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">From</span>
                      <span className="truncate font-medium text-foreground">{selectedEmail.from_address}</span>
                    </div>
                  ) : null}
                  {selectedEmail.to_address ? (
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">To</span>
                      <span className="truncate font-medium text-foreground">{selectedEmail.to_address}</span>
                    </div>
                  ) : null}
                  {selectedEmail.cc_address ? (
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">Cc</span>
                      <span className="truncate text-body-foreground">{selectedEmail.cc_address}</span>
                    </div>
                  ) : null}
                  {selectedEmail.bcc_address ? (
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">Bcc</span>
                      <span className="truncate text-body-foreground">{selectedEmail.bcc_address}</span>
                    </div>
                  ) : null}
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">{selectedEmail.sent_at ? 'Sent' : 'Recorded'}</span>
                    <span className="tabular-nums text-body-foreground">
                      {formatDateTime(selectedEmail.sent_at ?? selectedEmail.created_at)}
                    </span>
                  </div>
                  {selectedEmail.external_message_id ? (
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">Gmail ID</span>
                      <span className="truncate font-mono text-[11px] text-body-foreground">
                        {selectedEmail.external_message_id}
                      </span>
                    </div>
                  ) : null}
                </div>

                {selectedEmail.error ? (
                  <Banner icon={<AlertTriangle />} title={selectedEmail.send_result_unknown ? 'Send status uncertain' : 'Delivery error'}>
                    {selectedEmail.error}
                  </Banner>
                ) : null}

                <div className="rounded-lg border border-border bg-card p-3 text-xs leading-5 text-foreground whitespace-pre-wrap">
                  {selectedEmail.body || '(Empty message body)'}
                </div>

                {Array.isArray(selectedEmail.attachments) && selectedEmail.attachments.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-muted-foreground">Attachments</div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedEmail.attachments.map((att, idx) => (
                        <span
                          key={att.document_id ?? idx}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary px-2 py-1 text-[11px] text-body-foreground"
                        >
                          <Paperclip className="h-3 w-3" />
                          {att.file_name || 'Document'}
                          {att.size_bytes ? ` (${formatBytes(att.size_bytes)})` : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {selectedLogs.length > 0 ? (
                  <div className="space-y-1.5 border-t border-border pt-2.5">
                    <div className="text-[11px] font-medium text-muted-foreground">Supabase delivery log</div>
                    <div className="space-y-1">
                      {selectedLogs.map((log) => (
                        <div key={log.id} className="flex items-center justify-between gap-2 rounded border border-border/70 bg-secondary/30 px-2 py-1 text-[11px]">
                          <span className="truncate font-medium text-foreground">
                            {titleize(log.event)} · {titleize(log.status)}
                            {log.gmail_message_id ? ` (${log.gmail_message_id})` : ''}
                          </span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {formatHistoryTime(log.created_at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : inboxItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-3 py-8 text-center">
                <Mail className="mb-1.5 h-5 w-5 text-muted-foreground" strokeWidth={1.5} />
                <p className="text-xs font-medium text-foreground">No emails in this view</p>
                <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                  Emails drafted, queued, sent via Gmail, or logged from clients appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-2 pb-2">
                {inboxItems.map((item) => {
                  const inbound = isInboundEmail(item)
                  return (
                    <button
                      key={String(item.id)}
                      type="button"
                      onClick={() => setSelectedEmailId(String(item.id))}
                      className="w-full rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-foreground/30 hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {inbound ? (
                            <MailOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          ) : item.status === 'sent' ? (
                            <Send className="h-3.5 w-3.5 shrink-0 text-primary" />
                          ) : (
                            <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          )}
                          <span className="truncate text-[13px] font-medium text-foreground">
                            {item.subject || '(No subject)'}
                          </span>
                        </div>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          {formatHistoryTime(item.sent_at ?? item.created_at)}
                        </span>
                      </div>

                      <div className="mt-1 truncate text-xs text-body-foreground">
                        {formatInboxParty(item)}
                      </div>

                      {item.body ? (
                        <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                          {item.body}
                        </p>
                      ) : null}

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <StatusBadge label={titleize(item.status)} tone={approvalTone(item.status)} />
                        {item.send_via === 'gmail' ? <StatusBadge label="Gmail" tone="blue" /> : null}
                        {item.case_number ? (
                          <span className="ml-auto text-[11px] font-medium text-muted-foreground">
                            {item.case_number}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* AI Email Assistant draft modal */}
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
                {preview.to !== undefined ? <div className="mb-1 text-xs text-muted-foreground">To: {preview.to ?? 'no email address on file for this client'}</div> : null}
                <Textarea value={preview.body} onChange={(e) => setPreview({ ...preview, body: e.target.value })} readOnly={LIVE_DATA} rows={10} className="text-xs" />
                {preview.gaps && preview.gaps.length ? (
                  <p className="mt-2 text-xs text-muted-foreground">Missing from the records: {preview.gaps.join('; ')}</p>
                ) : null}
                {LIVE_DATA ? <p className="mt-2 text-xs text-muted-foreground">Saved to the matter. To change the wording, adjust the subject or task and draft again.</p> : null}
              </div>
            ) : null}
          </div>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Close</Button>
            <Button variant="outline" onClick={draft} disabled={busy}>{busy ? (LIVE_DATA ? 'Drafting, about 1 min…' : 'Drafting…') : 'Generate draft'}</Button>
            <Button onClick={draftAndSubmit} disabled={busy}><ShieldCheck className="h-4 w-4" /> Draft & submit for approval</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Log inbound client reply modal (persists to Supabase public.communications) */}
      <Dialog open={inboundOpen} onOpenChange={setInboundOpen}>
        <DialogContent className="bg-popover max-w-lg">
          <DialogHeader>
            <DialogTitle>Log inbound client email</DialogTitle>
            <DialogDescription>
              Save an email received from a client directly to Supabase so it appears in your Email Inbox History.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3.5 py-2">
            <div className="grid gap-1.5">
              <Label>Case *</Label>
              <Select value={inboundCaseId} onValueChange={setInboundCaseId}>
                <SelectTrigger><SelectValue placeholder="Choose a case…" /></SelectTrigger>
                <SelectContent>
                  {caseRows.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>{r.case_number} — {r.client_name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="in-from">From (client email) *</Label>
              <Input
                id="in-from"
                type="email"
                value={inboundFrom}
                onChange={(e) => setInboundFrom(e.target.value)}
                placeholder="client@example.com"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="in-subject">Subject *</Label>
              <Input
                id="in-subject"
                value={inboundSubject}
                onChange={(e) => setInboundSubject(e.target.value)}
                placeholder="Re: Repair order follow-up"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="in-body">Message *</Label>
              <Textarea
                id="in-body"
                rows={6}
                value={inboundBody}
                onChange={(e) => setInboundBody(e.target.value)}
                placeholder="Paste the client's reply…"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setInboundOpen(false)}>Cancel</Button>
            <Button type="button" disabled={savingInbound} onClick={() => void saveInbound()}>
              {savingInbound ? 'Saving…' : 'Save to Supabase inbox'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {LIVE_DATA && organizationId ? (
        gmailCaseId ? (
          <GmailComposeDialog
            open={gmailPickOpen}
            onOpenChange={(v) => { setGmailPickOpen(v); if (!v) setGmailCaseId('') }}
            organizationId={organizationId}
            caseId={gmailCaseId}
            gmailConnected={gmailConnected}
            onSaved={() => { void load() }}
          />
        ) : (
          <Dialog open={gmailPickOpen} onOpenChange={setGmailPickOpen}>
            <DialogContent className="bg-popover max-w-md">
              <DialogHeader>
                <DialogTitle>Select a case for Gmail email</DialogTitle>
                <DialogDescription>Every outbound email is linked to a matter for attachments and audit logging.</DialogDescription>
              </DialogHeader>
              <div className="grid gap-2 py-2">
                <Label>Case *</Label>
                <Select value={gmailCaseId} onValueChange={setGmailCaseId}>
                  <SelectTrigger><SelectValue placeholder="Choose a case…" /></SelectTrigger>
                  <SelectContent>
                    {caseRows.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.case_number} — {r.client_name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setGmailPickOpen(false)}>Cancel</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )
      ) : null}
    </div>
  )
}
