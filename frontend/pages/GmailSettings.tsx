// Gmail: connect your own Google account to send approved case email from
// it. Integration administrators also see the team's connections. Every rule
// is enforced again by the gmail-* Edge Functions and the database.
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { History, Loader2, Mail, ShieldCheck, Users } from 'lucide-react'
import { Banner, EmptyState, ErrorBlock, LoadingBlock, PageHeader, StatusBadge } from '../components/ui-bits'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { toast } from '../lib/shadcn/sonner'
import { useAuth } from '../auth/AuthProvider'
import { useGmail, type GmailData } from '../hooks/useGmail'
import { gmailService } from '../services/gmail.service'
import { formatDateTime, titleize } from '../lib/domain'
import type { OrgRole } from '../types/database.types'
import { ConfirmDialog, Td, Th, type Confirmation } from './team/shared'

const SUBTITLE = 'Send case email from your own Gmail address. Every email waits for an attorney’s approval, and LawFirm OS can only send: it cannot read your mailbox.'
const TONE: Record<string, 'green' | 'amber' | 'red' | 'neutral'> = { connected: 'green', pending: 'amber', error: 'red', revoked: 'red', disconnected: 'neutral' }
const LOG_TONE = { succeeded: 'green', failed: 'red', denied: 'amber', retrying: 'amber', unknown: 'amber' } as const
const EVENT: Record<string, string> = {
  oauth_started: 'Started Google sign-in', connected: 'Connected Gmail', connect_failed: 'Connection failed', token_refreshed: 'Checked connection',
  token_refresh_failed: 'Connection check failed', send: 'Send email', disconnected: 'Disconnected Gmail',
}

export default function GmailSettings({ embedded = false }: { embedded?: boolean } = {}) {
  const auth = useAuth()
  const header = !embedded ? <PageHeader title="Gmail" subtitle={SUBTITLE} /> : null
  if (auth.status === 'disabled') {
    return <div>{header}<Banner icon={<Mail />} title="Pending configuration">Gmail runs on Supabase, which is not configured in this environment. No email can be sent in demo mode.</Banner></div>
  }
  if (!auth.activeOrganization || !auth.activeMembership || !auth.user) {
    return <div>{header}<Card><LoadingBlock rows={4} /></Card></div>
  }
  return (
    <GmailWorkspace organizationId={auth.activeOrganization.id} userId={auth.user.id} role={auth.activeMembership.role as OrgRole}
      isOrgAdmin={auth.isOrgAdmin} header={header} />
  )
}

function GmailWorkspace({ organizationId, userId, role, isOrgAdmin, header }: { organizationId: string; userId: string; role: OrgRole; isOrgAdmin: boolean; header: React.ReactNode }) {
  const gmail = useGmail(organizationId, userId, role, isOrgAdmin)
  const [params, setParams] = useSearchParams()

  // Result of the Google sign-in redirect.
  useEffect(() => {
    const result = params.get('gmail')
    if (!result) return
    if (result === 'connected') toast.success('Gmail connected')
    else toast.error(params.get('reason') ?? 'Gmail could not be connected')
    const next = new URLSearchParams(params)
    next.delete('gmail'); next.delete('reason')
    setParams(next, { replace: true })
    void gmail.reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (gmail.loading) return <div>{header}<Card><LoadingBlock rows={5} /></Card></div>
  if (!gmail.access.send && !gmail.access.manage) {
    return (
      <div>
        {header}
        <ErrorBlock message={gmail.error} />
        <Card><EmptyState title="Sending email is not enabled for your role" hint="An administrator can give your role the “Connect your own Gmail and send approved case email” permission under Team & Access." icon={<Mail />} /></Card>
      </div>
    )
  }

  return (
    <div>
      {header}
      <ErrorBlock message={gmail.error} />
      {gmail.access.send && gmail.setup && !gmail.setup.configured ? (
        <Banner icon={<Mail />} title="Pending configuration" className="mb-6">
          The Google OAuth client is not set up on the server yet, so Gmail cannot be connected. An administrator adds it in Supabase Edge Function Secrets (see the setup guide).
        </Banner>
      ) : null}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {gmail.access.send ? <YourGmail gmail={gmail} organizationId={organizationId} /> : null}
        <HowItWorks />
      </div>
      {gmail.access.manage ? <TeamConnections gmail={gmail} organizationId={organizationId} userId={userId} /> : null}
      <EmailActivity gmail={gmail} />
    </div>
  )
}

function YourGmail({ gmail, organizationId }: { gmail: GmailData; organizationId: string }) {
  const conn = gmail.connection
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const live = conn?.status === 'connected' || conn?.status === 'error'
  const configured = gmail.setup?.configured === true

  const connect = async () => {
    setBusy('connect')
    const res = await gmailService.connect(organizationId)
    if (res.error !== null) { setBusy(null); toast.error(res.error) }
  }
  const check = async () => {
    setBusy('check')
    const res = await gmailService.check(organizationId)
    setBusy(null)
    if (res.error !== null) toast.error(res.error)
    else toast.success(`Gmail is working for ${res.data.emailAddress ?? 'your account'}`)
    await gmail.reload()
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="text-base">Your Gmail</CardTitle>
          <StatusBadge label={conn ? titleize(conn.status) : 'Not connected'} tone={conn ? TONE[conn.status] ?? 'neutral' : 'neutral'} />
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-[13px]">
        <dl className="grid grid-cols-[minmax(0,150px)_1fr] gap-x-4 gap-y-1.5">
          <dt className="text-muted-foreground">Sends as</dt><dd className="break-all text-foreground">{live || conn?.status === 'revoked' ? conn?.email_address ?? '—' : '—'}</dd>
          <dt className="text-muted-foreground">Access granted</dt><dd className="text-foreground">{live ? 'Send email only' : '—'}</dd>
          <dt className="text-muted-foreground">Connected</dt><dd className="text-foreground">{conn?.connected_at && live ? formatDateTime(conn.connected_at) : '—'}</dd>
          <dt className="text-muted-foreground">Last checked</dt><dd className="text-foreground">{conn?.last_refreshed_at && live ? formatDateTime(conn.last_refreshed_at) : '—'}</dd>
          <dt className="text-muted-foreground">Last email sent</dt><dd className="text-foreground">{conn?.last_used_at ? formatDateTime(conn.last_used_at) : '—'}</dd>
        </dl>
        {conn?.last_error && conn.status !== 'disconnected' ? <p className="rounded-lg border border-destructive/25 bg-destructive-soft px-3 py-2 text-destructive">{conn.last_error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button onClick={connect} disabled={!configured || busy !== null}>
            {busy === 'connect' ? <Loader2 className="animate-spin" /> : null} {conn && conn.status !== 'disconnected' ? 'Reconnect Gmail' : 'Connect Gmail'}
          </Button>
          {live ? <Button variant="outline" disabled={busy !== null || !configured} onClick={check}>{busy === 'check' ? <Loader2 className="animate-spin" /> : null} Check connection</Button> : null}
          {conn && conn.status !== 'disconnected' ? (
            <Button variant="ghost" className="text-destructive" disabled={busy !== null} onClick={() => setConfirmation({
              title: 'Disconnect Gmail?',
              body: 'LawFirm OS’s access is revoked at Google and the saved token is deleted. Approved emails that have not gone out yet will fail until you reconnect and request approval again.',
              action: 'Disconnect', destructive: true,
              run: async () => {
                const res = await gmailService.disconnect(organizationId)
                if (res.error !== null) { toast.error(res.error); return false }
                toast.success(res.data.revoked ? 'Gmail disconnected and access revoked at Google' : 'Gmail disconnected. Google did not confirm the revocation; you can also remove access in your Google account.')
                await gmail.reload()
                return true
              },
            })}>Disconnect</Button>
          ) : null}
        </div>
        <p className="text-xs leading-[18px] text-muted-foreground">
          Google asks for permission to send email on your behalf and to see your email address. LawFirm OS never reads, deletes or changes anything in your mailbox.
        </p>
      </CardContent>
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </Card>
  )
}

function HowItWorks() {
  return (
    <Card className="h-fit">
      <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} /> How sending works</CardTitle></CardHeader>
      <CardContent>
        <ol className="list-decimal space-y-1.5 pl-5 text-[13px] leading-5 text-body-foreground">
          <li>Write the email on the case’s Communications tab, with Cc, Bcc and case files attached.</li>
          <li>Request approval. An attorney other than you reviews exactly what will be sent, from which address.</li>
          <li>Once approved, it is sent from your Gmail. Nobody can send from your address but you.</li>
          <li>It shows as sent only when Gmail confirms it, with Gmail’s message id. If Gmail’s answer is unclear, it is not resent automatically.</li>
        </ol>
      </CardContent>
    </Card>
  )
}

function TeamConnections({ gmail, organizationId, userId }: { gmail: GmailData; organizationId: string; userId: string }) {
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-foreground"><Users className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} /> Team Gmail connections</h2>
      {gmail.team.length === 0 ? <Card><EmptyState title="No one has connected Gmail yet" /></Card> : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border"><tr><Th>Member</Th><Th>Gmail address</Th><Th>Status</Th><Th>Last email sent</Th><Th className="text-right">Action</Th></tr></thead>
              <tbody>
                {gmail.team.map((c) => (
                  <tr key={c.id} className="border-b border-border last:border-0">
                    <Td><div className="text-foreground">{c.profile?.full_name ?? c.profile?.email ?? 'Team member'}</div></Td>
                    <Td className="break-all text-body-foreground">{c.email_address ?? '—'}</Td>
                    <Td><StatusBadge label={titleize(c.status)} tone={TONE[c.status] ?? 'neutral'} /></Td>
                    <Td className="whitespace-nowrap text-muted-foreground">{c.last_used_at ? formatDateTime(c.last_used_at) : '—'}</Td>
                    <Td className="text-right">
                      {c.status !== 'disconnected' && c.user_id !== userId ? (
                        <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirmation({
                          title: 'Disconnect this member’s Gmail?',
                          body: 'Use this when someone leaves or a mailbox should no longer be used. Their access is revoked at Google and the token deleted; they can connect again if they still have permission.',
                          action: 'Disconnect', destructive: true,
                          run: async () => {
                            const res = await gmailService.disconnect(organizationId, c.user_id)
                            if (res.error !== null) { toast.error(res.error); return false }
                            toast.success('Gmail disconnected')
                            await gmail.reload()
                            return true
                          },
                        })}>Disconnect</Button>
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </section>
  )
}

function EmailActivity({ gmail }: { gmail: GmailData }) {
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-foreground"><History className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} /> Activity</h2>
      {gmail.logs.length === 0 ? <Card><EmptyState title="No Gmail activity yet" /></Card> : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border"><tr><Th>When</Th><Th>Event</Th><Th>Result</Th><Th>Gmail message id</Th></tr></thead>
              <tbody>
                {gmail.logs.map((l) => (
                  <tr key={l.id} className="border-b border-border align-top last:border-0">
                    <Td className="whitespace-nowrap text-muted-foreground">{formatDateTime(l.created_at)}</Td>
                    <Td><div className="text-foreground">{EVENT[l.event] ?? l.event}</div>{l.attempt ? <div className="text-xs text-muted-foreground">Attempt {l.attempt}</div> : null}</Td>
                    <Td>
                      <StatusBadge label={titleize(l.status)} tone={LOG_TONE[l.status as keyof typeof LOG_TONE] ?? 'neutral'} />
                      {l.error ? <div className="mt-1 max-w-md text-xs leading-[18px] text-muted-foreground">{l.error}</div> : null}
                    </Td>
                    <Td className="font-mono text-xs text-muted-foreground">{l.gmail_message_id ?? '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </section>
  )
}
