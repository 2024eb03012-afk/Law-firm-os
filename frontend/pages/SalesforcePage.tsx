// Salesforce: read accounts, contacts and leads from the firm's Salesforce
// org, propose updates that an approver signs off on, and (for integration
// managers) connect, inspect and monitor the connection. Every rule is
// enforced again by the salesforce Edge Function and the database.
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Activity, Cloud, GitPullRequestArrow, Gauge, ShieldCheck } from 'lucide-react'
import { Banner, EmptyState, ErrorBlock, LoadingBlock, PageHeader, StatStrip } from '../components/ui-bits'
import { Card } from '../lib/shadcn/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../lib/shadcn/tabs'
import { toast } from '../lib/shadcn/sonner'
import { useAuth } from '../auth/AuthProvider'
import { useSalesforce } from '../hooks/useSalesforce'
import { formatDateTime, titleize } from '../lib/domain'
import type { OrgRole } from '../types/database.types'
import { RecordsTab } from './salesforce/RecordsTab'
import { ConnectionTab } from './salesforce/ConnectionTab'
import { UpdatesTab } from './salesforce/UpdatesTab'
import { ActivityTab } from './salesforce/ActivityTab'

const SUBTITLE = 'Accounts, contacts and leads from your firm’s Salesforce org. Reading is live; every change waits for an approver before it is written.'

export default function SalesforcePage({ embedded = false }: { embedded?: boolean } = {}) {
  const auth = useAuth()
  if (auth.status === 'disabled') {
    return (
      <div>
        {!embedded ? <PageHeader title="Salesforce" subtitle={SUBTITLE} /> : null}
        <Banner icon={<Cloud />} title="Pending configuration">The Salesforce integration runs on Supabase, which is not configured in this environment.</Banner>
      </div>
    )
  }
  if (!auth.activeOrganization || !auth.activeMembership) {
    return <div>{!embedded ? <PageHeader title="Salesforce" /> : null}<Card><LoadingBlock rows={4} /></Card></div>
  }
  return <SalesforceWorkspace organizationId={auth.activeOrganization.id} role={auth.activeMembership.role as OrgRole} isOrgAdmin={auth.isOrgAdmin} embedded={embedded} />
}

function SalesforceWorkspace({ organizationId, role, isOrgAdmin, embedded }: { organizationId: string; role: OrgRole; isOrgAdmin: boolean; embedded: boolean }) {
  const sf = useSalesforce(organizationId, role, isOrgAdmin)
  const [params, setParams] = useSearchParams()
  const connected = sf.connection?.status === 'connected'
  const [tab, setTab] = useState<string | null>(null)

  // Result of the Salesforce sign-in redirect.
  useEffect(() => {
    const result = params.get('salesforce')
    if (!result) return
    if (result === 'connected') toast.success('Salesforce connected and inspected')
    else toast.error(params.get('reason') ?? 'Salesforce could not be connected')
    setParams({}, { replace: true })
    setTab('connection')
    void sf.reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (sf.loading) return <div>{!embedded ? <PageHeader title="Salesforce" subtitle={SUBTITLE} /> : null}<Card><LoadingBlock rows={6} /></Card></div>
  if (!sf.access.view && !sf.access.manage) {
    return (
      <div>
        {!embedded ? <PageHeader title="Salesforce" subtitle={SUBTITLE} /> : null}
        <ErrorBlock message={sf.error} />
        <Card><EmptyState title="Salesforce is not enabled for your role" hint="An administrator can give your role the “Read Salesforce accounts, contacts and leads” permission under Team & Access." icon={<Cloud />} /></Card>
      </div>
    )
  }

  const cfg = sf.connection?.config ?? {}
  const pending = sf.updates.filter((u) => u.status === 'pending_approval').length
  const current = tab ?? (connected && sf.access.view ? 'records' : sf.access.manage ? 'connection' : 'records')

  return (
    <div>
      {!embedded ? <PageHeader title="Salesforce" subtitle={SUBTITLE} art /> : null}
      <ErrorBlock message={sf.error} />
      <StatStrip
        className="mb-6 sm:grid-cols-2 xl:grid-cols-4"
        items={[
          { label: 'Connection', value: sf.connection ? titleize(sf.connection.status) : 'Not set up', hint: cfg.connected_as ? `As ${cfg.connected_as}` : 'No Salesforce user yet', icon: <ShieldCheck /> },
          { label: 'Last health check', value: sf.connection?.last_health_check_at ? formatDateTime(sf.connection.last_health_check_at) : '—', hint: sf.connection?.last_error ? 'Last check reported a problem' : 'Checked every 15 minutes while connected', icon: <Activity /> },
          { label: 'API calls left today', value: cfg.daily_api_remaining !== undefined ? cfg.daily_api_remaining.toLocaleString() : '—', hint: cfg.daily_api_max ? `Of ${cfg.daily_api_max.toLocaleString()} for the org` : 'Reported by Salesforce', icon: <Gauge /> },
          { label: 'Updates awaiting approval', value: pending, hint: `${sf.updates.filter((u) => u.status === 'applied').length} applied so far`, icon: <GitPullRequestArrow /> },
        ]}
      />
      <Tabs value={current} onValueChange={setTab}>
        <TabsList>
          {sf.access.view ? <TabsTrigger value="records">Records</TabsTrigger> : null}
          <TabsTrigger value="updates">Updates</TabsTrigger>
          {sf.access.manage ? <TabsTrigger value="connection">Connection</TabsTrigger> : null}
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
        {sf.access.view ? <TabsContent value="records"><RecordsTab sf={sf} organizationId={organizationId} /></TabsContent> : null}
        <TabsContent value="updates"><UpdatesTab sf={sf} /></TabsContent>
        {sf.access.manage ? <TabsContent value="connection"><ConnectionTab sf={sf} organizationId={organizationId} /></TabsContent> : null}
        <TabsContent value="activity"><ActivityTab sf={sf} /></TabsContent>
      </Tabs>
    </div>
  )
}
