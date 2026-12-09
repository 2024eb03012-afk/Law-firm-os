import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Loader2, Mail, Paperclip, RefreshCw, Send, ShieldCheck } from 'lucide-react'
import { Card, CardContent } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../lib/shadcn/dialog'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { Textarea } from '../lib/shadcn/textarea'
import { toast } from '../lib/shadcn/sonner'
import { Banner, EmptyState, ErrorBlock, LoadingBlock, StatusBadge, approvalTone } from './ui-bits'
import { useAuth } from '../auth/AuthProvider'
import {
  addressProblem,
  gmailService,
  MAX_ATTACHMENT_BYTES,
  newIdempotencyKey,
  type AttachableDocument,
  type CaseEmail,
  type EmailConnection,
  type EmailDraft,
  type GmailAccess,
} from '../services/gmail.service'
import { formatBytes, formatDateTime, titleize } from '../lib/domain'
import type { OrgRole } from '../types/database.types'

type ComposeDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  organizationId: string
  caseId: string
  defaultTo?: string | null
  editing?: CaseEmail | null
  gmailConnected: boolean
  onSaved: () => void
}

export function GmailComposeDialog({
  open,
  onOpenChange,
  organizationId,
  caseId,
  defaultTo,
  editing,
  gmailConnected,
  onSaved,
}: ComposeDialogProps) {
  const [to, setTo] = useState('')
  const [cc, setCc] = useState('')
  const [bcc, setBcc] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [attachments, setAttachments] = useState<string[]>([])
  const [docs, setDocs] = useState<AttachableDocument[]>([])
  const [docsLoading, setDocsLoading] = useState(false)
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey())
  const [saving, setSaving] = useState<'draft' | 'submit' | null>(null)

  useEffect(() => {
    if (!open) return
    if (editing) {
      setTo(editing.to_address ?? '')
      setCc(editing.cc_address ?? '')
      setBcc(editing.bcc_address ?? '')
      setSubject(editing.subject ?? '')
      setBody(editing.body ?? '')
      setAttachments((editing.attachments ?? []).map((a) => a.document_id))
    } else {
      setTo(defaultTo ?? '')
      setCc('')
      setBcc('')
      setSubject('')
      setBody('')
      setAttachments([])
      setIdempotencyKey(newIdempotencyKey())
    }
  }, [open, editing, defaultTo])

  useEffect(() => {
    if (!open || !caseId) return
    let active = true
    setDocsLoading(true)
    void gmailService.attachableDocuments(caseId).then((res) => {
      if (!active) return
      setDocsLoading(false)
      if (res.error) toast.error(res.error)
      else setDocs(res.data ?? [])
    })
    return () => { active = false }
  }, [open, caseId])

  const totalBytes = useMemo(
    () => docs.filter((d) => attachments.includes(d.id)).reduce((sum, d) => sum + (d.size_bytes ?? 0), 0),
    [docs, attachments],
  )

  const toggleDoc = (docId: string) => {
    setAttachments((prev) => (prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]))
  }

  const handleSave = async (submit: boolean) => {
    const err = addressProblem(to, 'To', true) || addressProblem(cc, 'Cc') || addressProblem(bcc, 'Bcc')
    if (err) { toast.error(err); return }
    if (!subject.trim()) { toast.error('Subject is required'); return }
    if (totalBytes > MAX_ATTACHMENT_BYTES) {
      toast.error(`Attachments exceed ${formatBytes(MAX_ATTACHMENT_BYTES)} limit`)
      return
    }
    if (submit && !gmailConnected) {
      toast.error('Connect your Gmail account in Integrations before requesting approval')
      return
    }

    const draft: EmailDraft = { to, cc, bcc, subject, body, attachments }
    setSaving(submit ? 'submit' : 'draft')
    const res = editing
      ? await gmailService.updateEmail(editing.id, draft, submit)
      : await gmailService.createEmail({ organizationId, caseId, draft, submit, idempotencyKey })
    setSaving(null)
    if (res.error) { toast.error(res.error); return }
    toast.success(submit ? 'Email submitted for attorney approval' : 'Email draft saved')
    onOpenChange(false)
    onSaved()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-popover max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit Gmail email' : 'Compose Gmail email'}</DialogTitle>
          <DialogDescription>
            Emails are saved to the case and sent from your connected Gmail account only after attorney approval.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3.5 py-2">
          <div className="grid gap-1.5">
            <Label htmlFor="gm-to">To *</Label>
            <Input id="gm-to" value={to} onChange={(e) => setTo(e.target.value)} placeholder="client@example.com" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="gm-cc">Cc</Label>
              <Input id="gm-cc" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Comma-separated emails" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="gm-bcc">Bcc</Label>
              <Input id="gm-bcc" value={bcc} onChange={(e) => setBcc(e.target.value)} placeholder="Comma-separated emails" />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="gm-subject">Subject *</Label>
            <Input id="gm-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Case update" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="gm-body">Message *</Label>
            <Textarea id="gm-body" rows={8} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write the client message…" />
          </div>

          <div className="grid gap-1.5">
            <div className="flex items-center justify-between text-xs">
              <Label>Case document attachments</Label>
              <span className={totalBytes > MAX_ATTACHMENT_BYTES ? 'text-destructive' : 'text-muted-foreground'}>
                {formatBytes(totalBytes)} / {formatBytes(MAX_ATTACHMENT_BYTES)}
              </span>
            </div>
            {docsLoading ? (
              <p className="text-xs text-muted-foreground">Loading case documents…</p>
            ) : docs.length === 0 ? (
              <p className="text-xs text-muted-foreground">No uploaded files available to attach on this case.</p>
            ) : (
              <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg border border-border p-2.5">
                {docs.map((d) => {
                  const checked = attachments.includes(d.id)
                  return (
                    <label key={d.id} className="flex cursor-pointer items-center gap-2 text-xs">
                      <input type="checkbox" checked={checked} onChange={() => toggleDoc(d.id)} className="h-3.5 w-3.5 rounded border-input" />
                      <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-foreground">{d.file_name || d.title}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{formatBytes(d.size_bytes)}</span>
                    </label>
                  )
                })}
              </div>
            )}
          </div>

          {!gmailConnected ? (
            <div className="rounded-lg border border-warning/25 bg-warning-soft/70 px-3 py-2 text-xs text-body-foreground">
              Your Gmail account is not connected yet. Save as draft now, then{' '}
              <Link to="/integrations?tab=gmail" className="font-medium underline">connect Gmail</Link> before submitting for approval.
            </div>
          ) : null}
        </div>

        <DialogFooter className="flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" variant="outline" disabled={saving !== null} onClick={() => void handleSave(false)}>
            {saving === 'draft' ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save draft
          </Button>
          <Button type="button" disabled={saving !== null || !gmailConnected} onClick={() => void handleSave(true)}>
            {saving === 'submit' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            Submit for approval
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function GmailCaseEmails({
  caseId,
  defaultTo,
  onChanged,
}: {
  caseId: string
  defaultTo?: string | null
  onChanged?: () => void
}) {
  const auth = useAuth()
  const organizationId = auth.activeOrganization?.id ?? ''
  const userId = auth.user?.id ?? ''
  const role = (auth.activeMembership?.role ?? 'ops') as OrgRole

  const [access, setAccess] = useState<GmailAccess>({ send: false, manage: false })
  const [connection, setConnection] = useState<EmailConnection | null>(null)
  const [emails, setEmails] = useState<CaseEmail[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [composeOpen, setComposeOpen] = useState(false)
  const [editing, setEditing] = useState<CaseEmail | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [retryTarget, setRetryTarget] = useState<CaseEmail | null>(null)
  const [confirmNotSent, setConfirmNotSent] = useState(false)

  const load = useCallback(async () => {
    if (!organizationId || !userId || !caseId) { setLoading(false); return }
    setLoading(true)
    setError(null)
    const [acc, conn, list] = await Promise.all([
      gmailService.access(organizationId, role, auth.isOrgAdmin),
      gmailService.connection(organizationId, userId),
      gmailService.caseEmails(caseId),
    ])
    setAccess(acc.data ?? { send: false, manage: false })
    setConnection(conn.data)
    setEmails(list.data ?? [])
    setError(acc.error ?? conn.error ?? list.error)
    setLoading(false)
  }, [organizationId, userId, role, auth.isOrgAdmin, caseId])

  useEffect(() => {
    void load()
  }, [load])

  const connected = connection?.status === 'connected'

  const changeStatus = async (id: string, status: 'draft' | 'pending_approval' | 'cancelled', label: string) => {
    setBusyId(id)
    const res = await gmailService.setStatus(id, status)
    setBusyId(null)
    if (res.error) { toast.error(res.error); return }
    toast.success(label)
    await load()
    onChanged?.()
  }

  const runRetry = async (email: CaseEmail, confirmed: boolean) => {
    setBusyId(email.id)
    const res = await gmailService.retry(organizationId, email.id, confirmed)
    setBusyId(null)
    if (res.error) { toast.error(res.error); return }
    toast.success(res.data?.status === 'sent' ? 'Email sent via Gmail' : `Send status: ${titleize(res.data?.status ?? 'queued')}`)
    setRetryTarget(null)
    setConfirmNotSent(false)
    await load()
    onChanged?.()
  }

  if (loading) return <LoadingBlock rows={3} />

  return (
    <div className="space-y-4">
      <ErrorBlock message={error} />

      {access.send ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3">
          <div className="flex items-center gap-2.5 text-xs">
            <Mail className="h-4 w-4 text-primary" />
            {connected ? (
              <span className="text-body-foreground">
                Gmail connected as <span className="font-medium text-foreground">{connection.email_address}</span> · sends after attorney approval
              </span>
            ) : (
              <span className="text-body-foreground">
                Gmail not connected · <Link to="/integrations?tab=gmail" className="font-medium text-foreground underline">connect your Gmail</Link> to request approval and send
              </span>
            )}
          </div>
          <Button size="sm" onClick={() => { setEditing(null); setComposeOpen(true) }}>
            <Send className="h-3.5 w-3.5" /> Compose Gmail email
          </Button>
        </div>
      ) : null}

      {emails.length === 0 ? (
        <EmptyState
          title="No Gmail emails on this case"
          hint={access.send ? 'Use Compose Gmail email above to draft and submit client emails through Gmail.' : 'Gmail drafts and sent emails appear here.'}
          icon={<Mail />}
        />
      ) : (
        <div className="grid gap-2.5">
          {emails.map((m) => {
            const isOwner = m.created_by === userId && access.send
            const isBusy = busyId === m.id
            return (
              <Card key={m.id}>
                <CardContent className="space-y-2.5 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-sm font-medium text-foreground">{m.subject || '(No subject)'}</span>
                    <StatusBadge label={titleize(m.status)} tone={approvalTone(m.status)} />
                    <span className="ml-auto text-xs text-muted-foreground">{formatDateTime(m.sent_at ?? m.created_at)}</span>
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>To: <span className="text-body-foreground">{m.to_address || '—'}</span></span>
                    {m.cc_address ? <span>Cc: <span className="text-body-foreground">{m.cc_address}</span></span> : null}
                    {m.from_address ? <span>From: <span className="text-body-foreground">{m.from_address}</span></span> : null}
                    {m.external_message_id ? <span className="font-mono">Gmail ID: {m.external_message_id}</span> : null}
                  </div>

                  {m.body ? <p className="whitespace-pre-wrap text-xs leading-5 text-body-foreground">{m.body}</p> : null}

                  {Array.isArray(m.attachments) && m.attachments.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {m.attachments.map((a) => (
                        <span key={a.document_id} className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary px-2 py-0.5 text-[11px] text-body-foreground">
                          <Paperclip className="h-3 w-3" /> {a.file_name} ({formatBytes(a.size_bytes)})
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {m.error ? (
                    <Banner icon={<AlertTriangle />} title={m.send_result_unknown ? 'Send status uncertain' : 'Send issue'}>
                      {m.error}
                    </Banner>
                  ) : null}

                  {isOwner ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {(m.status === 'draft' || m.status === 'failed') ? (
                        <Button variant="outline" size="sm" className="h-7 text-xs" disabled={isBusy} onClick={() => { setEditing(m); setComposeOpen(true) }}>
                          Edit
                        </Button>
                      ) : null}
                      {m.status === 'draft' ? (
                        <Button size="sm" className="h-7 text-xs" disabled={isBusy || !connected} onClick={() => void changeStatus(m.id, 'pending_approval', 'Submitted for attorney approval')}>
                          Submit for approval
                        </Button>
                      ) : null}
                      {m.status === 'pending_approval' ? (
                        <Button variant="outline" size="sm" className="h-7 text-xs" disabled={isBusy} onClick={() => void changeStatus(m.id, 'draft', 'Moved back to draft')}>
                          Move to draft
                        </Button>
                      ) : null}
                      {m.status === 'failed' ? (
                        <Button
                          size="sm"
                          className="h-7 text-xs"
                          disabled={isBusy}
                          onClick={() => {
                            if (m.send_result_unknown) {
                              setRetryTarget(m)
                              setConfirmNotSent(false)
                            } else {
                              void runRetry(m, false)
                            }
                          }}
                        >
                          {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Retry send
                        </Button>
                      ) : null}
                      {(m.status === 'draft' || m.status === 'pending_approval' || m.status === 'failed') ? (
                        <Button variant="ghost" size="sm" className="h-7 text-xs text-destructive" disabled={isBusy} onClick={() => void changeStatus(m.id, 'cancelled', 'Email cancelled')}>
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {organizationId ? (
        <GmailComposeDialog
          open={composeOpen}
          onOpenChange={setComposeOpen}
          organizationId={organizationId}
          caseId={caseId}
          defaultTo={defaultTo}
          editing={editing}
          gmailConnected={connected}
          onSaved={() => { void load(); onChanged?.() }}
        />
      ) : null}

      <Dialog open={Boolean(retryTarget)} onOpenChange={(v) => { if (!v) { setRetryTarget(null); setConfirmNotSent(false) } }}>
        <DialogContent className="bg-popover max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm email was not already sent</DialogTitle>
            <DialogDescription>
              Gmail timed out or disconnected mid-request, so the email might already be in your Sent folder. Check Gmail before retrying to avoid sending a duplicate.
            </DialogDescription>
          </DialogHeader>
          <label className="flex cursor-pointer items-start gap-2.5 py-2 text-xs leading-5 text-body-foreground">
            <input type="checkbox" checked={confirmNotSent} onChange={(e) => setConfirmNotSent(e.target.checked)} className="mt-1 h-4 w-4 rounded border-input" />
            <span>I checked my Gmail Sent folder and confirmed this email was not sent.</span>
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setRetryTarget(null); setConfirmNotSent(false) }}>Cancel</Button>
            <Button disabled={!confirmNotSent || !retryTarget || busyId !== null} onClick={() => retryTarget && void runRetry(retryTarget, true)}>
              Retry send now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
