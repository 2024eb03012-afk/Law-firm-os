// Attorney Approval Center: human-in-the-loop gate for every consequential AI output.
import { useEffect, useState } from 'react'
import { ScanSearch, Check, X, MessageSquareWarning, Eye, Hourglass, AlertTriangle, CircleCheck, ShieldCheck, FileText, Mail, FilePen, Tags, Workflow } from 'lucide-react'
import { ScalesMark } from '../components/KnightMark'
import { Card, CardContent } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../lib/shadcn/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { Textarea } from '../lib/shadcn/textarea'
import { toast } from '../lib/shadcn/sonner'
import { PageHeader, StatusBadge, approvalTone, DemoNotice, StatStrip, LoadingBlock, ErrorBlock, priorityTone, IconTile, EmptyState } from '../components/ui-bits'
import { useListApprovals, useResolveApproval } from '../hooks/backend/approvals'
import { LIVE_DATA } from '../lib/live'
import type { ApprovalRow } from '../lib/api-types'
import { APPROVAL_TYPE_LABELS, PRIORITY_LABELS, formatDateTime, titleize } from '../lib/domain'

const TYPE_ICONS: Record<string, typeof FileText> = {
  case_analysis: ScanSearch,
  legal_draft: FilePen,
  email_draft: Mail,
  document_classification: Tags,
  workflow_action: Workflow,
  communication: Mail,
  document: FilePen,
  filing: FileText,
  agent_action: Workflow,
}

function Meta({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 truncate text-body-foreground">{value}</dd>
    </div>
  )
}

export default function ApprovalCenter() {
  const list = useListApprovals({ cachePolicy: 'stale-while-revalidate' })
  const resolve = useResolveApproval()
  const [statusFilter, setStatusFilter] = useState('pending')
  const [preview, setPreview] = useState<ApprovalRow | null>(null)
  const [deciding, setDeciding] = useState<ApprovalRow | null>(null)
  const [decision, setDecision] = useState<'approved' | 'rejected' | 'changes_requested'>('approved')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () => list.trigger({ status: statusFilter === 'all' ? undefined : statusFilter })
  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter])

  const rows = ((list.data as { rows?: ApprovalRow[] } | null)?.rows ?? []) as ApprovalRow[]

  const decide = async () => {
    if (!deciding) return
    setBusy(true)
    const res = await resolve.trigger({ approvalId: deciding.id, decision, note: note || undefined })
    setBusy(false)
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(`"${deciding.item_name}" ${decision.replace('_', ' ')} — activity logged`)
    setDeciding(null); setNote('')
    load()
  }

  return (
    <div>
      <PageHeader
        title="Approval Center"
        subtitle="Every consequential AI action stops here: legal drafts, client emails, case analyses, document classifications, and workflow actions wait for an attorney decision."
        actions={
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              {['pending', 'approved', 'rejected', 'changes_requested', 'all'].map((s) => (
                <SelectItem key={s} value={s}>{s === 'all' ? 'All statuses' : titleize(s)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      {LIVE_DATA ? (
        <DemoNotice title="Attorney sign-off gate">
          Approving a decision logs the audit trail. Approved Gmail client emails are queued automatically and sent from the author&apos;s connected Gmail account.
        </DemoNotice>
      ) : (
        <DemoNotice>
          Approving an email draft marks it approved for the record — in this demo nothing is ever actually sent. All decisions write an activity log entry.
        </DemoNotice>
      )}
      <ErrorBlock message={list.error ?? resolve.error} />

      <StatStrip
        className="mb-6 sm:grid-cols-2 xl:grid-cols-4"
        items={[
          { label: 'Pending', value: rows.filter((r) => r.status === 'pending').length, hint: 'Waiting for attorney decision', icon: <Hourglass /> },
          { label: 'High priority', value: rows.filter((r) => r.priority === 'high' && r.status === 'pending').length, hint: 'Pending and high priority', icon: <AlertTriangle /> },
          { label: 'Resolved', value: rows.filter((r) => r.status !== 'pending').length, hint: 'In current view', icon: <CircleCheck /> },
          { label: 'AI agents', value: new Set(rows.map((r) => r.agent_name)).size, hint: 'Agents represented here', icon: <ScalesMark /> },
        ]}
      />

      {!list.data && list.loading ? <LoadingBlock rows={5} /> : rows.length === 0 ? (
        <Card><EmptyState title="Nothing in this view" hint="Items that need an attorney decision appear here." icon={<ShieldCheck />} /></Card>
      ) : (
        <div className="grid gap-4">
          {rows.map((a) => {
            const Icon = TYPE_ICONS[a.item_type] ?? FileText
            return (
              <Card key={a.id} className={a.status === 'pending' && a.priority === 'high' ? 'border-l-2 border-l-gold' : undefined}>
                <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-start">
                  <IconTile className="h-11 w-11"><Icon /></IconTile>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground">{APPROVAL_TYPE_LABELS[a.item_type] ?? titleize(a.item_type)}</span>
                      <StatusBadge label={titleize(a.status)} tone={approvalTone(a.status)} />
                      <StatusBadge label={`${PRIORITY_LABELS[a.priority] ?? a.priority} priority`} tone={priorityTone(a.priority)} />
                    </div>
                    <div className="knight-title mt-1.5 text-[18px] leading-6 text-foreground">{a.item_name}</div>
                    <dl className="mt-3 grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2 xl:grid-cols-4">
                      <Meta label="Related case" value={<span className="font-semibold text-foreground">{a.case_number}</span>} />
                      <Meta label="Client" value={a.client_name} />
                      <Meta label="AI agent" value={a.agent_name ?? '—'} />
                      <Meta label="Created" value={formatDateTime(a.created_at)} />
                    </dl>
                    {a.preview ? (
                      <p className="mt-3 border-l-2 border-border pl-3 text-[13px] leading-5 text-body-foreground">{a.preview}</p>
                    ) : null}
                    {a.status !== 'pending' ? (
                      <div className="mt-3 text-xs text-muted-foreground">
                        Resolved {formatDateTime(a.resolved_at)} by {a.resolved_by}{a.resolution_note ? ` — "${a.resolution_note}"` : ''}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2 lg:w-[176px] lg:flex-col">
                    {a.status === 'pending' ? (
                      <>
                        <Button size="sm" className="lg:w-full" onClick={() => { setDeciding(a); setDecision('approved'); setNote('') }}><Check /> Approve</Button>
                        <Button size="sm" variant="outline" className="lg:w-full" onClick={() => { setDeciding(a); setDecision('changes_requested'); setNote('') }}><MessageSquareWarning /> Request changes</Button>
                        <Button size="sm" variant="outline" className="text-destructive lg:w-full" onClick={() => { setDeciding(a); setDecision('rejected'); setNote('') }}><X /> Reject</Button>
                      </>
                    ) : null}
                    <Button size="sm" variant="ghost" className="lg:w-full" onClick={() => setPreview(a)}><Eye /> Preview</Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Decision dialog */}
      <Dialog open={Boolean(deciding)} onOpenChange={(open) => { if (!open) setDeciding(null) }}>
        <DialogContent className="bg-popover max-w-md">
          <DialogHeader>
            <DialogTitle>{titleize(decision)}: {deciding?.item_name}</DialogTitle>
            <DialogDescription>Your decision is recorded in the audit log and propagated to the linked draft or workflow.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid gap-2">
              <Label>Decision</Label>
              <Select value={decision} onValueChange={(v) => setDecision(v as 'approved' | 'rejected' | 'changes_requested')}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="approved">Approve</SelectItem>
                  <SelectItem value="changes_requested">Request changes</SelectItem>
                  <SelectItem value="rejected">Reject</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="decisionNote">Note (optional)</Label>
              <Input id="decisionNote" value={note} onChange={(e) => setNote(e.target.value)}  placeholder="Reason or instructions" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeciding(null)}>Cancel</Button>
            <Button onClick={decide} disabled={busy}>Confirm {titleize(decision)}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Preview dialog */}
      <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open) setPreview(null) }}>
        <DialogContent className="bg-popover max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{preview?.item_name}</DialogTitle>
            <DialogDescription>Full content awaiting review.</DialogDescription>
          </DialogHeader>
          <Textarea readOnly value={preview?.content ?? ''} rows={18} className="font-display text-[15px] leading-relaxed" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)}>Close</Button>
            {preview?.status === 'pending' ? (
              <Button onClick={() => { setDeciding(preview); setDecision('approved'); setPreview(null) }}>
                <Check className="h-4 w-4" /> Approve this item
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
