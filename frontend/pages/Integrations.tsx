// Integrations: connection cards with honest demo states + Workspace MCP URL for Claude/external AI clients.
import { useEffect, useState } from 'react'
import {
  Info, Link2, Mail, HardDrive, CalendarDays, Building2, MessageSquare,
  PenLine, Plug, Database, FileText, Copy, Waypoints,
} from 'lucide-react'
import { ScalesMark } from '../components/KnightMark'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../lib/shadcn/dialog'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../lib/shadcn/tabs'
import { toast } from '../lib/shadcn/sonner'
import { PageHeader, StatusBadge, Banner, FilterPills, IconTile, LoadingBlock, ErrorBlock, EmptyState } from '../components/ui-bits'
import { LIVE_DATA } from '../lib/live'
import { useListIntegrations, useUpdateIntegration } from '../hooks/backend/integrations'
import { saveNetDocumentsDraftConfig } from '../services/integrations.service'
import { useSearchParams } from 'react-router-dom'
import { getInboundMcpEndpoint } from '../services/mcp.service'
import SalesforcePage from './SalesforcePage'
import McpSettings from './McpSettings'
import GmailSettings from './GmailSettings'
import type { IntegrationRow } from '../lib/api-types'
import emailLogo from '../assets/integrations/email.png'
import driveLogo from '../assets/integrations/google-drive.png'
import microsoftLogo from '../assets/integrations/microsoft-365.png'
import calendarLogo from '../assets/integrations/google-calendar.png'
import salesforceLogo from '../assets/integrations/salesforce.png'
import netdocumentsLogo from '../assets/integrations/netdocuments.png'
import slackLogo from '../assets/integrations/slack.png'
import databaseLogo from '../assets/integrations/database.png'
import openaiLogo from '../assets/integrations/openai.png'
import researchLogo from '../assets/integrations/legal-research.png'
import chatgptIcon from '../assets/integrations/chatgpt-icon.png'
import claudeIcon from '../assets/integrations/claude-icon.png'
import geminiIcon from '../assets/integrations/gemini-icon.png'
import { formatDateTime, titleize } from '../lib/domain'

const TONES: Record<string, 'green' | 'amber' | 'red' | 'neutral'> = {
  connected: 'green', demo: 'amber', error: 'red', not_connected: 'neutral',
}

// Monochrome category glyphs; no third-party logos are implied.
function iconFor(i: IntegrationRow): React.ComponentType<{ className?: string }> {
  const text = `${i.name} ${i.category}`.toLowerCase()
  if (/mcp|protocol/.test(text)) return Waypoints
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
  'Gmail': emailLogo,
  'Google Drive': driveLogo,
  'Microsoft 365': microsoftLogo,
  'Calendar': calendarLogo,
  'CRM': salesforceLogo,
  'Salesforce': salesforceLogo,
  'NetDocuments': netdocumentsLogo,
  'Slack': slackLogo,
  'Document Storage': databaseLogo,
  'AI Model Provider': openaiLogo,
  'Legal Research Provider': researchLogo,
}

type StatusFilter = 'all' | 'connected' | 'not_connected' | 'demo' | 'error'

export default function Integrations() {
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab')
  const activeTab = rawTab === 'salesforce' ? 'salesforce' : rawTab === 'mcp' ? 'mcp' : rawTab === 'gmail' ? 'gmail' : 'overview'
  const setActiveTab = (tab: string) => {
    setSearchParams(tab === 'salesforce' || tab === 'mcp' || tab === 'gmail' ? { tab } : {}, { replace: true })
  }
  const list = useListIntegrations({ cachePolicy: 'stale-while-revalidate' })
  const update = useUpdateIntegration()
  const [configuring, setConfiguring] = useState<IntegrationRow | null>(null)
  const [connectTool, setConnectTool] = useState<IntegrationRow | null>(null)
  const [ndMode, setNdMode] = useState<'ndconnect' | 'rest'>('ndconnect')
  const [ndRegion, setNdRegion] = useState('US (vault.netvoyage.com)')
  const [ndCabinet, setNdCabinet] = useState('')
  const [savingNd, setSavingNd] = useState(false)
  const [nextStatus, setNextStatus] = useState('demo')
  const [filter, setFilter] = useState<StatusFilter>('all')

  const inboundMcp = getInboundMcpEndpoint()

  const load = () => list.trigger({})
  useEffect(() => {
    if (activeTab === 'overview') load()
    /* eslint-disable-line react-hooks/exhaustive-deps */
  }, [activeTab])

  const rows = ((list.data as { rows?: IntegrationRow[] } | null)?.rows ?? []) as IntegrationRow[]
  const count = (st: string) => rows.filter((r) => r.status === st).length
  const visible = filter === 'all' ? rows : rows.filter((r) => r.status === filter)
  const filterOptions: { value: StatusFilter; label: string; count: number }[] = [
    { value: 'all', label: 'All', count: rows.length },
    { value: 'connected', label: 'Connected', count: count('connected') },
    { value: 'not_connected', label: 'Not connected', count: count('not_connected') },
  ]
  if (!LIVE_DATA || count('demo') > 0) filterOptions.push({ value: 'demo', label: 'Demo', count: count('demo') })
  if (count('error') > 0) filterOptions.push({ value: 'error', label: 'Error', count: count('error') })

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label} copied`)
    } catch {
      toast.error('Could not copy to clipboard')
    }
  }

  const apply = async () => {
    if (!configuring) return
    const res = await update.trigger({ integrationId: configuring.id, status: nextStatus as 'not_connected' | 'demo' | 'connected' | 'error' })
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(`"${configuring.name}" state updated (demo)`)
    setConfiguring(null)
    load()
  }

  const scrollToMcp = () => {
    setActiveTab('overview')
    window.setTimeout(() => {
      document.getElementById('mcp-connector-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 50)
  }

  return (
    <div>
      <PageHeader title="Integrations" />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList>
          <TabsTrigger value="overview">All integrations</TabsTrigger>
          <TabsTrigger value="gmail" className="gap-2">
            <img src={emailLogo} alt="" className="h-4 w-4 object-contain" />
            Gmail
          </TabsTrigger>
          <TabsTrigger value="salesforce" className="gap-2">
            <img src={salesforceLogo} alt="" className="h-4 w-4 object-contain" />
            Salesforce
          </TabsTrigger>
          <TabsTrigger value="mcp" className="gap-2">
            <Waypoints className="h-4 w-4" />
            MCP
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-0">
          {LIVE_DATA ? null : (
            <Banner icon={<Link2 />} title="Integration environment (demo)">
              Connection states below are demo values. Only the AI Model Provider is configured server-side in this workspace.
              Credentials are never stored in the browser.
            </Banner>
          )}
          <ErrorBlock message={list.error ?? update.error} />

          <FilterPills className="mb-5" label="Filter by status" value={filter} onChange={setFilter} options={filterOptions} />

      {!list.data && list.loading ? <LoadingBlock rows={4} /> : visible.length === 0 ? (
        <Card><EmptyState title="No integrations in this state" icon={<Plug />} /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {visible.map((i) => {
            const Icon = iconFor(i)
            const isMcp = i.name === 'MCP Connector'
            const isSalesforce = i.name === 'CRM' || /salesforce/i.test(i.name)
            const isGmail = i.name === 'Email' || /gmail/i.test(i.name)
            return (
              <Card key={i.id} className="flex flex-col">
                <CardHeader className="pb-3">
                  <div className="flex items-start gap-3">
                    {LOGOS[i.name] ? (
                      <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-card shadow-sheet">
                        <img
                          src={LOGOS[i.name]}
                          alt=""
                          className={
                            i.name === 'CRM' || i.name === 'Salesforce'
                              ? 'h-7 w-8 object-contain'
                              : i.name === 'NetDocuments'
                                ? 'h-7 w-7 rounded-md object-cover'
                                : 'h-6 w-6 object-contain'
                          }
                        />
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
                  {(!LIVE_DATA || isMcp || isGmail || isSalesforce || i.status !== 'connected') ? (
                    <Button
                      variant="outline"
                      className="w-full"
                      onClick={() => {
                        if (isMcp) {
                          scrollToMcp()
                        } else if (isGmail) {
                          setActiveTab('gmail')
                        } else if (isSalesforce) {
                          setActiveTab('salesforce')
                        } else if (LIVE_DATA) {
                          setConnectTool(i)
                        } else {
                          setConfiguring(i)
                          setNextStatus(i.status === 'demo' ? 'not_connected' : 'demo')
                        }
                      }}
                    >
                      {isMcp
                        ? 'View MCP URL'
                        : isGmail
                          ? (i.status === 'connected' ? 'Manage Gmail' : 'Connect Gmail')
                          : isSalesforce
                            ? (i.status === 'connected' ? 'Manage Salesforce' : 'Connect Salesforce')
                            : LIVE_DATA
                              ? `Connect ${i.name === 'Legal Research Provider' ? 'tool' : i.name}`
                              : 'Configure'}
                    </Button>
                  ) : (
                    <Button variant="outline" className="w-full" disabled>
                      Managed server-side
                    </Button>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Workspace MCP Server URL for Claude & External AI Models */}
      <section id="mcp-connector-section" className="mt-8 space-y-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-foreground">
            <Waypoints className="h-5 w-5 text-primary" /> MCP Connector (Connect Claude / External AI to Law OS)
          </h2>
        </div>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">Workspace MCP Server URL</CardTitle>
              <Button variant="outline" size="sm" onClick={() => setActiveTab('mcp')}>Manage MCP</Button>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-secondary/40 px-3 py-2.5">
              <div className="flex shrink-0 items-center gap-1.5" aria-label="Compatible AI clients: ChatGPT, Claude, Gemini">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-white p-1.5 shadow-sheet" title="ChatGPT">
                  <img src={chatgptIcon} alt="ChatGPT" className="h-full w-full object-contain" />
                </span>
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-white p-1.5 shadow-sheet" title="Claude">
                  <img src={claudeIcon} alt="Claude" className="h-full w-full object-contain" />
                </span>
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-white p-1.5 shadow-sheet" title="Gemini">
                  <img src={geminiIcon} alt="Gemini" className="h-full w-full object-contain" />
                </span>
              </div>
              <p className="min-w-0 flex-1 text-[13px] leading-5 text-body-foreground">
                Copy this MCP Server URL into Claude Desktop, Claude Code, or any MCP-compatible external AI client to connect it to LawFirm OS.
              </p>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">MCP Server URL ({inboundMcp.transport})</Label>
              <div className="flex gap-2">
                <Input readOnly value={inboundMcp.url} className="font-mono text-xs bg-muted/40" />
                <Button variant="outline" size="icon" onClick={() => copyText(inboundMcp.url, 'MCP URL')} aria-label="Copy MCP URL">
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-muted-foreground">Claude / External MCP Client Config JSON</Label>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => copyText(inboundMcp.claudeConfigJson, 'Claude MCP config')}
                >
                  <Copy className="mr-1 h-3 w-3" /> Copy JSON
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed text-foreground">
                {inboundMcp.claudeConfigJson}
              </pre>
            </div>
            <div className="flex items-start gap-2 rounded-lg border border-border bg-secondary/40 p-2.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
              <span>
                Clients sign in per user through LawFirm OS&apos;s OAuth 2.1 sign-in page, must be approved by an administrator, and see only what that user can see. Tool settings, approved apps and call history are on the MCP page.
              </span>
            </div>
          </CardContent>
        </Card>
      </section>
        </TabsContent>

        <TabsContent value="gmail" className="mt-0">
          <GmailSettings embedded />
        </TabsContent>

        <TabsContent value="salesforce" className="mt-0">
          <SalesforcePage embedded />
        </TabsContent>

        <TabsContent value="mcp" className="mt-0">
          <McpSettings embedded />
        </TabsContent>
      </Tabs>

      <Dialog open={Boolean(connectTool)} onOpenChange={(open) => { if (!open) setConnectTool(null) }}>
        <DialogContent className="bg-popover max-w-md">
          <DialogHeader>
            <DialogTitle>Connect {connectTool?.name}</DialogTitle>
            <DialogDescription>
              {connectTool?.name === 'NetDocuments'
                ? 'Choose how your firm connects to NetDocuments. Credentials are always kept server-side.'
                : `${connectTool?.name} is currently not connected. Connect via an external MCP server or wait until direct OAuth credentials are configured server-side.`}
            </DialogDescription>
          </DialogHeader>

          {connectTool?.name === 'NetDocuments' ? (
            <div className="grid gap-3 py-2">
              <div className="grid gap-1.5">
                <Label>Connection method</Label>
                <Select value={ndMode} onValueChange={(v) => setNdMode(v as 'ndconnect' | 'rest')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ndconnect">ndConnect (MCP server)</SelectItem>
                    <SelectItem value="rest">NetDocuments REST API (OAuth 2.0)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>Data-center region</Label>
                <Select value={ndRegion} onValueChange={setNdRegion}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="US (vault.netvoyage.com)">US (vault.netvoyage.com)</SelectItem>
                    <SelectItem value="EU (eu.netdocuments.com)">EU (eu.netdocuments.com)</SelectItem>
                    <SelectItem value="AU (au.netdocuments.com)">AU (au.netdocuments.com)</SelectItem>
                    <SelectItem value="Canada (ca.netdocuments.com)">Canada (ca.netdocuments.com)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="nd-cabinet">Cabinet ID (optional)</Label>
                <Input id="nd-cabinet" value={ndCabinet} onChange={(e) => setNdCabinet(e.target.value)} placeholder="NG-XXXXXXXX" />
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                {ndMode === 'ndconnect'
                  ? 'Save your workspace preference, then add your ndConnect MCP server URL under Integrations → MCP → External servers.'
                  : 'OAuth Client ID and Secret stay in Supabase Edge Function Secrets; status remains Not connected until OAuth setup completes.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3 py-2 text-xs leading-5 text-body-foreground">
              <div className="rounded-lg border border-border bg-secondary/40 p-3">
                <div className="font-medium text-foreground">Supported connection options</div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                  <li>Connect an external MCP server for {connectTool?.name} under the <strong>MCP</strong> tab so the AI assistant can query it securely.</li>
                  <li>Or configure server-side OAuth credentials in Supabase Edge Function Secrets when ready to enable direct sync.</li>
                </ul>
              </div>
            </div>
          )}

          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => setConnectTool(null)}>Close</Button>
            {connectTool?.name === 'NetDocuments' ? (
              <>
                <Button
                  variant="outline"
                  disabled={savingNd}
                  onClick={async () => {
                    setSavingNd(true)
                    const res = await saveNetDocumentsDraftConfig({ mode: ndMode, region: ndRegion, cabinetId: ndCabinet })
                    setSavingNd(false)
                    if ('error' in res) { toast.error(res.error); return }
                    toast.success('NetDocuments preferences saved')
                    setConnectTool(null)
                    load()
                  }}
                >
                  {savingNd ? 'Saving…' : 'Save setup'}
                </Button>
                {ndMode === 'ndconnect' ? (
                  <Button onClick={() => { setConnectTool(null); setActiveTab('mcp') }}>
                    Open MCP Servers
                  </Button>
                ) : null}
              </>
            ) : connectTool?.name !== 'Microsoft 365' ? (
              <Button onClick={() => { setConnectTool(null); setActiveTab('mcp') }}>
                Connect via MCP
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
