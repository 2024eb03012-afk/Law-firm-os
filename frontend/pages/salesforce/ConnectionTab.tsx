// Connection settings for integration managers: External Client App details,
// sign-in, what the inspection found, which fields may be updated, health.
import { useState } from 'react'
import { Check, Copy, Loader2 } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '../../lib/shadcn/card'
import { Button } from '../../lib/shadcn/button'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'
import { toast } from '../../lib/shadcn/sonner'
import { cn } from '../../lib/shadcn/utils'
import { StatusBadge } from '../../components/ui-bits'
import { formatDateTime, titleize } from '../../lib/domain'
import { SF_OBJECTS, salesforceCallbackUrl, salesforceService, type SfObject } from '../../services/salesforce.service'
import type { SalesforceData } from '../../hooks/useSalesforce'
import { ConfirmDialog, type Confirmation } from '../team/shared'

const TONE: Record<string, 'green' | 'amber' | 'red' | 'neutral'> = { connected: 'green', pending_configuration: 'amber', error: 'red', disconnected: 'neutral' }

export function ConnectionTab({ sf, organizationId }: { sf: SalesforceData; organizationId: string }) {
  const conn = sf.connection
  const cfg = conn?.config ?? {}
  const callback = salesforceCallbackUrl()
  const [app, setApp] = useState({ loginUrl: cfg.login_url ?? '', clientId: '', clientSecret: '' })
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const hasApp = Boolean(conn?.credentials_set_at && cfg.login_url)
  const live = conn?.status === 'connected' || conn?.status === 'error'

  const run = async (name: string, fn: () => Promise<{ error: string | null }>, success: string) => {
    setBusy(name)
    const res = await fn()
    setBusy(null)
    if (res.error !== null) toast.error(res.error)
    else toast.success(success)
    await sf.reload()
    return res.error === null
  }

  const connect = async () => {
    setBusy('connect')
    const res = await salesforceService.authorize(organizationId)
    if (res.error !== null) { setBusy(null); toast.error(res.error); return }
    window.location.assign(res.data)
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-6">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-3">
              <CardTitle className="text-base">Status</CardTitle>
              <StatusBadge label={conn ? titleize(conn.status) : 'Not set up'} tone={conn ? TONE[conn.status] ?? 'neutral' : 'neutral'} />
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-[13px]">
            <dl className="grid grid-cols-[minmax(0,160px)_1fr] gap-x-4 gap-y-1.5">
              <dt className="text-muted-foreground">Login URL</dt><dd className="break-all text-foreground">{cfg.login_url ?? '—'}</dd>
              <dt className="text-muted-foreground">Instance</dt><dd className="break-all text-foreground">{cfg.instance_url ?? '—'}</dd>
              <dt className="text-muted-foreground">Connected as</dt><dd className="text-foreground">{cfg.connected_as ?? '—'}</dd>
              <dt className="text-muted-foreground">Salesforce org id</dt><dd className="font-mono text-xs text-foreground">{conn?.external_account_id ?? '—'}</dd>
              <dt className="text-muted-foreground">API version</dt><dd className="text-foreground">{cfg.api_version ?? '—'}</dd>
              <dt className="text-muted-foreground">Last health check</dt><dd className="text-foreground">{conn?.last_health_check_at ? formatDateTime(conn.last_health_check_at) : '—'}</dd>
            </dl>
            {conn?.last_error ? <p className="rounded-lg border border-destructive/25 bg-destructive-soft px-3 py-2 text-destructive">{conn.last_error}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button onClick={connect} disabled={!hasApp || busy !== null}>{busy === 'connect' ? <Loader2 className="animate-spin" /> : null} {live ? 'Reconnect' : 'Connect Salesforce'}</Button>
              {live ? <Button variant="outline" disabled={busy !== null} onClick={() => run('health', async () => { const r = await salesforceService.health(organizationId); return r.error !== null ? r : { error: r.data.ok ? null : r.data.error ?? 'Health check failed' } }, 'Salesforce is reachable')}>{busy === 'health' ? <Loader2 className="animate-spin" /> : null} Check now</Button> : null}
              {live ? <Button variant="outline" disabled={busy !== null} onClick={() => run('inspect', () => salesforceService.inspect(organizationId), 'Salesforce configuration inspected again')}>{busy === 'inspect' ? <Loader2 className="animate-spin" /> : null} Re-inspect</Button> : null}
              {conn && conn.status !== 'disconnected' && conn.status !== 'pending_configuration' ? (
                <Button variant="ghost" className="text-destructive" disabled={busy !== null} onClick={() => setConfirmation({
                  title: 'Disconnect Salesforce?',
                  body: 'The saved authorization is revoked in Salesforce and deleted here. Approved updates that have not been written yet are cancelled. Your field choices are kept.',
                  action: 'Disconnect', destructive: true,
                  run: () => run('disconnect', () => salesforceService.disconnect(organizationId), 'Salesforce disconnected'),
                })}>Disconnect</Button>
              ) : null}
            </div>
            {!hasApp ? <p className="text-xs text-muted-foreground">Save the External Client App details first.</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">External Client App</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <ol className="list-decimal space-y-1.5 pl-5 text-[13px] leading-5 text-body-foreground">
              <li>In Salesforce Setup, open <span className="font-medium">External Client App Manager</span> and create an app with OAuth enabled.</li>
              <li>Set the callback URL below, select the scopes <span className="font-mono text-xs">api</span> and <span className="font-mono text-xs">refresh_token</span>, and require PKCE and a secret for the web server flow.</li>
              <li>Connect with a dedicated integration user whose profile or permission set allows only what LawFirm OS should read and update.</li>
            </ol>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Callback URL</Label>
              <div className="flex gap-2">
                <Input readOnly value={callback ?? 'Supabase is not configured'} className="bg-secondary/50 font-mono text-xs" />
                <Button variant="outline" size="icon" aria-label="Copy callback URL" disabled={!callback} onClick={async () => { await navigator.clipboard.writeText(callback!).catch(() => {}); toast.success('Callback URL copied') }}><Copy className="h-4 w-4" strokeWidth={1.5} /></Button>
              </div>
            </div>
            <div className="space-y-1.5"><Label htmlFor="sf-login">My Domain URL</Label><Input id="sf-login" placeholder="https://yourfirm.my.salesforce.com" value={app.loginUrl} onChange={(e) => setApp({ ...app, loginUrl: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="sf-key">Consumer key</Label><Input id="sf-key" autoComplete="off" className="font-mono text-xs" value={app.clientId} onChange={(e) => setApp({ ...app, clientId: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="sf-secret">Consumer secret</Label><Input id="sf-secret" type="password" autoComplete="off" value={app.clientSecret} onChange={(e) => setApp({ ...app, clientSecret: e.target.value })} /></div>
            <p className="text-xs text-muted-foreground">
              {hasApp ? `Saved ${formatDateTime(conn!.credentials_set_at)}. Saving again replaces them and requires connecting again.` : 'Stored in Supabase Vault on the server. They cannot be viewed again.'}
            </p>
            <Button variant="outline" disabled={busy !== null || !app.loginUrl.trim() || !app.clientId.trim() || !app.clientSecret.trim()} onClick={async () => {
              const done = await run('save', () => salesforceService.saveApp(organizationId, app), 'App details saved. Now connect Salesforce.')
              if (done) setApp({ ...app, clientId: '', clientSecret: '' })
            }}>{busy === 'save' ? <Loader2 className="animate-spin" /> : null} Save app details</Button>
          </CardContent>
        </Card>
      </div>

      <Card className="h-fit">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">What this connection can do</CardTitle>
          <p className="text-[13px] text-muted-foreground">{cfg.inspected_at ? `Inspected ${formatDateTime(cfg.inspected_at)}. Only fields the Salesforce user can see are listed.` : 'Connect Salesforce to inspect which objects and fields are available.'}</p>
        </CardHeader>
        <CardContent className="space-y-5">
          {cfg.unavailable?.length ? <p className="text-[13px] text-body-foreground">Not available to this Salesforce user: {cfg.unavailable.join(', ')}.</p> : null}
          {SF_OBJECTS.filter((o) => cfg.objects?.[o]).map((o) => <ObjectAccess key={o} sf={sf} organizationId={organizationId} object={o} />)}
        </CardContent>
      </Card>
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </div>
  )
}

function ObjectAccess({ sf, organizationId, object }: { sf: SalesforceData; organizationId: string; object: SfObject }) {
  const s = sf.connection!.config.objects![object]!
  const saved = sf.connection!.config.writable_fields?.[object] ?? []
  const [chosen, setChosen] = useState<Set<string>>(new Set(saved))
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const updateable = s.fields.filter((f) => f.updateable)
  const dirty = chosen.size !== saved.length || saved.some((f) => !chosen.has(f))

  return (
    <div className="rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">{s.label}</span>
        <StatusBadge label={s.queryable ? 'Read' : 'No read'} tone={s.queryable ? 'green' : 'neutral'} />
        <StatusBadge label={s.searchable ? 'Search' : 'No search'} tone={s.searchable ? 'green' : 'neutral'} />
        <StatusBadge label={s.updateable ? 'Update' : 'No update'} tone={s.updateable ? 'green' : 'neutral'} />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{s.fields.length} fields visible · {saved.length ? `Open for updates: ${saved.map((f) => s.fields.find((x) => x.name === f)?.label ?? f).join(', ')}` : 'No fields open for updates'}</p>
      {s.updateable && updateable.length ? (
        <div className="mt-3">
          <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setOpen(!open)}>{open ? 'Hide fields' : 'Choose fields people may propose changes to'}</Button>
          {open ? (
            <div className="mt-2 space-y-3">
              <div className="grid max-h-64 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                {updateable.map((f) => {
                  const on = chosen.has(f.name)
                  return (
                    <button key={f.name} type="button" role="checkbox" aria-checked={on}
                      onClick={() => setChosen((p) => { const n = new Set(p); if (on) n.delete(f.name); else n.add(f.name); return n })}
                      className="flex items-center gap-2 rounded-md text-left text-[13px] text-body-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                      <span className={cn('inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border', on ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card')}>
                        {on ? <Check className="h-3 w-3" strokeWidth={2} /> : null}
                      </span>
                      <span className="truncate">{f.label} <span className="font-mono text-[11px] text-muted-foreground">{f.name}</span></span>
                    </button>
                  )
                })}
              </div>
              <Button size="sm" disabled={!dirty || busy} onClick={async () => {
                setBusy(true)
                const res = await salesforceService.setWritableFields(organizationId, object, [...chosen])
                setBusy(false)
                if (res.error !== null) toast.error(res.error)
                else toast.success(`${s.label} fields saved`)
                await sf.reload()
              }}>{busy ? <Loader2 className="animate-spin" /> : null} Save fields</Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
