// Integrations: connection cards with honest demo states.
import { useEffect, useState } from 'react'
import { Info, Link2, Mail, HardDrive, CalendarDays, Building2, MessageSquare, PenLine, Plug, Database, FileText } from 'lucide-react'
import { ScalesMark } from '../components/KnightMark'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../lib/shadcn/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { toast } from '../lib/shadcn/sonner'
import { PageHeader, StatusBadge, Banner, FilterPills, IconTile, LoadingBlock, ErrorBlock, EmptyState } from '../components/ui-bits'
import { useListIntegrations, useUpdateIntegration } from '../hooks/backend/integrations'
import type { IntegrationRow } from '../lib/api-types'
import emailLogo from '../assets/integrations/email.png'
import driveLogo from '../assets/integrations/google-drive.png'
import microsoftLogo from '../assets/integrations/microsoft-365.png'
import calendarLogo from '../assets/integrations/google-calendar.png'
import salesforceLogo from '../assets/integrations/salesforce.png'
import databaseLogo from '../assets/integrations/database.png'
import openaiLogo from '../assets/integrations/openai.png'
import researchLogo from '../assets/integrations/legal-research.png'
import { formatDateTime, titleize } from '../lib/domain'

const TONES: Record<string, 'green' | 'amber' | 'red' | 'neutral'> = {
  connected: 'green', demo: 'amber', error: 'red', not_connected: 'neutral',
}

// Monochrome category glyphs; no third-party logos are implied.
function iconFor(i: IntegrationRow): React.ComponentType<{ className?: string }> {
  const text = `${i.name} ${i.category}`.toLowerCase()
  if (/mail|smtp|outlook|gmail/.test(text)) return Mail
  if (/calendar|schedul/.test(text)) return CalendarDays
  if (/crm|salesforce|client/.test(text)) return Building2
  if (/ai|model|llm|openai|claude/.test(text)) return ScalesMark
  if (/sign/.test(text)) return PenLine
  if (/sms|chat|messag|slack|teams/.test(text)) return MessageSquare
  if (/document|netdoc|dms/.test(text)) return FileText
  if (/storage|drive|file/.test(text)) return HardDrive
  if (/data|warehouse|database/.test(text)) return Database
  return Plug
}

// Provider logos shown on the cards. A logo identifies the service only; the
// status pill is the sole indicator of whether it is actually connected.
const LOGOS: Record<string, string> = {
  'Email': emailLogo,
  'Google Drive': driveLogo,
  'Microsoft 365': microsoftLogo,
  'Calendar': calendarLogo,
  'CRM': salesforceLogo,
  'Document Storage': databaseLogo,
  'AI Model Provider': openaiLogo,
  'Legal Research Provider': researchLogo,
}

type StatusFilter = 'all' | 'connected' | 'not_connected' | 'demo' | 'error'

export default function Integrations() {
  const list = useListIntegrations({ cachePolicy: 'stale-while-revalidate' })
  const update = useUpdateIntegration()
  const [configuring, setConfiguring] = useState<IntegrationRow | null>(null)
  const [nextStatus, setNextStatus] = useState('demo')
  const [filter, setFilter] = useState<StatusFilter>('all')

  const load = () => list.trigger({})
  useEffect(() => { load() /* eslint-disable-line react-hooks/exhaustive-deps */ }, [])

  const rows = ((list.data as { rows?: IntegrationRow[] } | null)?.rows ?? []) as IntegrationRow[]
  const count = (st: string) => rows.filter((r) => r.status === st).length
  const visible = filter === 'all' ? rows : rows.filter((r) => r.status === filter)
  const filterOptions: { value: StatusFilter; label: string; count: number }[] = [
    { value: 'all', label: 'All', count: rows.length },
    { value: 'connected', label: 'Connected', count: count('connected') },
    { value: 'not_connected', label: 'Not connected', count: count('not_connected') },
    { value: 'demo', label: 'Demo', count: count('demo') },
  ]
  if (count('error') > 0) filterOptions.push({ value: 'error', label: 'Error', count: count('error') })

  const apply = async () => {
    if (!configuring) return
    const res = await update.trigger({ integrationId: configuring.id, status: nextStatus as 'not_connected' | 'demo' | 'connected' | 'error' })
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(`"${configuring.name}" state updated (demo)`)
    setConfiguring(null)
    load()
  }

  return (
    <div>
      <PageHeader
        title="Integrations"
        subtitle="Connections to email, storage, scheduling, CRM, and AI services. A card never shows connected unless the integration is genuinely configured and tested."
      />
      <Banner icon={<Link2 />} title="Integration environment (demo)">
        Connection states below are demo values. Only the AI Model Provider (Retool-managed OpenAI, key stored server-side) is actually
        configured in this workspace. Credentials are never stored in the browser.
      </Banner>
      <ErrorBlock message={list.error ?? update.error} />

      <FilterPills className="mb-5" label="Filter by status" value={filter} onChange={setFilter} options={filterOptions} />

      {!list.data && list.loading ? <LoadingBlock rows={4} /> : visible.length === 0 ? (
        <Card><EmptyState title="No integrations in this state" icon={<Plug />} /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {visible.map((i) => {
            const Icon = iconFor(i)
            return (
              <Card key={i.id} className="flex flex-col">
                <CardHeader className="pb-3">
                  <div className="flex items-start gap-3">
                    {LOGOS[i.name] ? (
                      <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-card shadow-sheet">
                        <img src={LOGOS[i.name]} alt="" className={i.name === 'CRM' ? 'h-7 w-8 object-contain' : 'h-6 w-6 object-contain'} />
                      </span>
                    ) : (
                      <IconTile tone="neutral" className="h-11 w-11"><Icon /></IconTile>
                    )}
                    <div className="min-w-0 flex-1">
                      <CardTitle className="truncate">{i.name}</CardTitle>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">{i.category}</div>
                    </div>
                  </div>
                  <div className="pt-2"><StatusBadge label={titleize(i.status)} tone={TONES[i.status] ?? 'neutral'} /></div>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col gap-3">
                  <p className="text-[13px] leading-5 text-body-foreground">{i.description}</p>
                  {i.last_synced ? <p className="text-xs text-muted-foreground">Last sync: {formatDateTime(i.last_synced)}</p> : null}
                  {i.config_note ? (
                    <div className="mt-auto flex items-start gap-2 rounded-lg border border-warning/15 bg-warning-soft/70 p-2.5 text-xs leading-[18px] text-body-foreground">
                      <Info className="mt-px h-3.5 w-3.5 shrink-0 text-warning" strokeWidth={1.5} /> {i.config_note}
                    </div>
                  ) : <div className="mt-auto" />}
                  <Button variant="outline" className="w-full" onClick={() => { setConfiguring(i); setNextStatus(i.status === 'demo' ? 'not_connected' : 'demo') }}>
                    Configure
                  </Button>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog open={Boolean(configuring)} onOpenChange={(open) => { if (!open) setConfiguring(null) }}>
        <DialogContent className="bg-popover max-w-md">
          <DialogHeader>
            <DialogTitle>Configure {configuring?.name}</DialogTitle>
            <DialogDescription>
              Set the demo connection state. Real credentials are never stored in this prototype, and a card cannot be marked connected without a tested configuration.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Select value={nextStatus} onValueChange={setNextStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="not_connected">Not connected</SelectItem>
                <SelectItem value="demo">Demo state</SelectItem>
                <SelectItem value="error">Error state</SelectItem>
                <SelectItem value="connected">Connected (requires real configuration)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfiguring(null)}>Cancel</Button>
            <Button onClick={apply}>Save state</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
