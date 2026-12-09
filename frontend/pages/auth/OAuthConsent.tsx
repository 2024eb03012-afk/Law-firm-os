// OAuth consent for external MCP clients (Supabase Auth's OAuth 2.1 server
// sends people here as /oauth/consent?authorization_id=...). Signed-out
// visitors go through /login and come back with the same query string.
//
// Approving here only lets the app act as you. It still cannot reach LawFirm OS
// until an administrator approves that app for your organization, and every
// tool call stays limited to what you are allowed to see and do.
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { AuthLayout, AuthSplash, FormMessage } from '../../auth/AuthLayout'
import { Button } from '../../lib/shadcn/button'
import { mcpService, type OAuthAuthorizationDetails } from '../../services/mcp.service'

const SCOPE_LABELS: Record<string, string> = {
  openid: 'Confirm who you are',
  email: 'See your email address',
  profile: 'See your name',
  phone: 'See your phone number',
}

export default function OAuthConsent() {
  const [params] = useSearchParams()
  const authorizationId = params.get('authorization_id') ?? ''
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    if (!authorizationId) { setError('This link is missing its authorization request. Start the connection again from the app.'); return }
    let live = true
    void mcpService.authorizationDetails(authorizationId).then((res) => {
      if (!live) return
      if (res.error !== null) { setError(res.error); return }
      if ('redirect_url' in res.data) { setLeaving(true); window.location.assign(res.data.redirect_url); return }
      setDetails(res.data)
    })
    return () => { live = false }
  }, [authorizationId])

  const decide = async (approve: boolean) => {
    setBusy(approve ? 'approve' : 'deny')
    const res = await mcpService.decide(authorizationId, approve)
    if (res.error !== null) { setError(res.error); setBusy(null); return }
    setLeaving(true)
    window.location.assign(res.data)
  }

  if (leaving) return <AuthSplash />
  if (!details && !error) return <AuthSplash />

  if (!details) {
    return (
      <AuthLayout title="Connect an app">
        <FormMessage tone="error">{error}</FormMessage>
      </AuthLayout>
    )
  }

  const scopes = details.scope.split(/\s+/).filter(Boolean)
  let site: string | null = null
  try { site = details.client.uri ? new URL(details.client.uri).host : null } catch { site = null }
  let returnHost = details.redirect_uri
  try { returnHost = new URL(details.redirect_uri).host || details.redirect_uri } catch { /* keep as given */ }

  return (
    <AuthLayout
      title={`Connect ${details.client.name || 'this app'}`}
      subtitle={<>It wants to use LawFirm OS as <span className="font-medium text-foreground">{details.user.email}</span>.</>}
      footer={<>Change your mind later under MCP › Connected apps. App id <span className="font-mono text-xs">{details.client.id}</span></>}
    >
      <div className="space-y-5">
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <div>
          <div className="text-[13px] font-medium text-foreground">The app will be able to</div>
          <ul className="mt-2 space-y-1.5 text-[13px] leading-5 text-body-foreground">
            {scopes.map((s) => <li key={s}>{SCOPE_LABELS[s] ?? s}</li>)}
            <li>Use the LawFirm OS tools your administrator has turned on, limited to the matters you can already see</li>
          </ul>
        </div>
        <FormMessage tone="info">
          An administrator must also approve this app for your organization before it can reach any matter. Emails and documents it creates wait for attorney approval; nothing is sent or filed.
        </FormMessage>
        <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {site ? <><dt>Website</dt><dd className="truncate text-body-foreground">{site}</dd></> : null}
          <dt>Returns to</dt><dd className="truncate text-body-foreground">{returnHost}</dd>
        </dl>
        <div className="flex gap-3">
          <Button variant="outline" className="flex-1" disabled={busy !== null} onClick={() => decide(false)}>
            {busy === 'deny' ? <Loader2 className="animate-spin" /> : null} Deny
          </Button>
          <Button className="flex-1" disabled={busy !== null} onClick={() => decide(true)}>
            {busy === 'approve' ? <Loader2 className="animate-spin" /> : null} Allow
          </Button>
        </div>
      </div>
    </AuthLayout>
  )
}
