// Analytics: demo-estimate dashboards with charts and filters.
import { useEffect, useMemo, useState } from 'react'
import { Download, FolderOpen, UserCheck, Workflow, CircleDollarSign, ShieldCheck, Clock, Timer, XCircle, BarChart3, TrendingUp } from 'lucide-react'
import { ScalesMark } from '../components/KnightMark'
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { buildDailyUsageSeries } from '../lib/analytics-series'
import { summarizeAiModelsUsage } from '../lib/ai-models'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../lib/shadcn/table'
import { toast } from '../lib/shadcn/sonner'
import { LIVE_DATA } from '../lib/live'
import { PageHeader, StatStrip, DemoNotice, LoadingBlock, ErrorBlock, EmptyState } from '../components/ui-bits'
import { useGetAnalytics } from '../hooks/backend/analytics'
import { useListCases } from '../hooks/backend/cases'
import type { AnalyticsData, CaseListResult } from '../lib/api-types'

// Color constants aligned to charts and semantic UI.
const AXIS_TICK = { fontSize: 12, fill: 'hsl(var(--muted-foreground))', fontFamily: "'IBM Plex Mono', monospace" }
const TOOLTIP_STYLE = {
  background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 8,
  boxShadow: 'var(--shadow-float)', fontSize: 13, padding: '8px 12px',
}

export default function Analytics() {
  const [days, setDays] = useState('30')
  const [caseType, setCaseType] = useState('all')
  const [chartType, setChartType] = useState<'area' | 'bar'>('area')
  const analytics = useGetAnalytics()
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })

  useEffect(() => {
    cases.trigger({ pageSize: 50 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    analytics.trigger({ days: Number(days), caseType: caseType === 'all' ? undefined : caseType })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, caseType])

  const typed = analytics.data as AnalyticsData | null
  const caseTypes = ((cases.data as CaseListResult | null)?.facets.caseTypes ?? [])

  const usageSeries = useMemo(
    () => buildDailyUsageSeries(typed?.usageByDay ?? [], Number(days)),
    [typed?.usageByDay, days],
  )
  const agentSeries = (typed?.usageByAgent ?? []).map((a) => ({ agent: a.agent_name.replace(' Agent', ''), runs: Number(a.runs) }))
  const modelUsageRows = useMemo(() => summarizeAiModelsUsage(typed?.modelSplit ?? []), [typed?.modelSplit])
  const totalModelRuns = modelUsageRows.reduce((n, m) => n + m.runs, 0)
  const rankedAgents = [...agentSeries].sort((a, b) => b.runs - a.runs)
  const maxRuns = Math.max(1, ...rankedAgents.map((a) => a.runs))
  const totalTokens = usageSeries.reduce((n, d) => n + d.tokens, 0)
  const totalCost = usageSeries.reduce((n, d) => n + d.cost, 0)

  const exportReport = () => {
    if (!typed) return
    const lines = [
      'LawFirm OS — Analytics Report (DEMO ESTIMATES)',
      `Period: last ${days} days | Case type: ${caseType}`,
      '',
      ...Object.entries(typed.kpis).map(([k, v]) => `${k}: ${v}`),
      '',
      'Usage by agent:',
      ...typed.usageByAgent.map((a) => `  ${a.agent_name}: ${a.runs} runs, ${a.tokens} tokens, $${Number(a.cost).toFixed(4)}`),
      '',
      'Usage by AI model:',
      ...modelUsageRows.map((m) => `  ${m.label} (${m.providerLabel}): ${m.runs} runs (${m.sharePct}%), ${m.tokens} tokens, $${m.cost.toFixed(4)}`),
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `knight-analytics-${days}d.txt`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Report downloaded (demo estimates)')
  }

  return (
    <div>
      <PageHeader
        title="Analytics"
        subtitle="How the AI workforce is used across matters: volume, review load and estimated cost"
        actions={
          <>
            <Select value={days} onValueChange={setDays}>
              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>{['7', '30', '90'].map((d) => <SelectItem key={d} value={d}>Last {d} days</SelectItem>)}</SelectContent>
            </Select>
            <Select value={caseType} onValueChange={setCaseType}>
              <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All case types</SelectItem>
                {caseTypes.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button variant="outline" onClick={exportReport}><Download className="h-4 w-4" /> Export report</Button>
          </>
        }
      />
      <DemoNotice>
        {typed?.demoNotice ?? 'All figures are demo estimates computed from fictional demonstration data.'}
      </DemoNotice>
      <ErrorBlock message={analytics.error} />

      {!typed && analytics.loading ? <LoadingBlock rows={6} /> : typed ? (
        <>
          <StatStrip
            className="sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
            items={[
              { label: 'Cases processed', value: typed.kpis.totalCases, hint: `${typed.kpis.closedWon} closed won`, icon: <FolderOpen /> },
              { label: 'AI tasks', value: typed.kpis.aiTasksCompleted, hint: 'Runs recorded in period', icon: <ScalesMark /> },
              { label: 'Human review rate', value: `${typed.kpis.humanReviewRate}%`, hint: LIVE_DATA ? 'Approvals decided by a person' : 'Share of tasks closed by people', icon: <UserCheck /> },
              { label: 'Workflow success', value: `${typed.kpis.workflowSuccessRate}%`, hint: 'Completed of all executions', icon: <Workflow /> },
              { label: LIVE_DATA ? 'AI cost per case' : 'Est. AI cost per case', value: typed.kpis.estCostPerCase == null ? '—' : `$${typed.kpis.estCostPerCase.toFixed(2)}`, hint: LIVE_DATA ? 'Recorded AI spend over cases in period' : 'Demo model estimate', icon: <CircleDollarSign /> },
            ]}
          />
          <StatStrip
            className="mt-4 sm:grid-cols-2 xl:grid-cols-4"
            items={[
              { label: 'Pending approvals', value: typed.kpis.pendingApprovals, hint: 'Runs awaiting sign-off', emphasis: typed.kpis.pendingApprovals > 0, icon: <ShieldCheck /> },
              { label: 'Est. hours saved', value: typed.kpis.estHoursSaved ?? '—', hint: typed.kpis.estHoursSaved == null ? 'Not measured yet' : '0.35h per run, demo estimate', icon: <Clock /> },
              { label: 'Avg. document processing', value: typed.kpis.avgDocProcessingHours == null ? '—' : `${typed.kpis.avgDocProcessingHours}h`, hint: typed.kpis.avgDocProcessingHours == null ? 'Not measured yet' : 'Modeled demo estimate', icon: <Timer /> },
              { label: 'Failed executions', value: typed.workflowStats.failed, hint: 'Workflow runs marked failed', icon: <XCircle /> },
            ]}
          />

          {/* The main chart: token usage across the period */}
          <Card className="mt-6">
            <div className="flex flex-wrap items-end justify-between gap-4 px-5 pt-5">
              <div>
                <h2 className="knight-title text-[19px] leading-6 text-foreground">AI usage</h2>
                <p className="mt-1 text-[13px] text-muted-foreground">Tokens per day, last {days} days</p>
              </div>
              <div className="flex items-end gap-4">
                <div className="inline-flex rounded-lg border border-border bg-secondary/50 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setChartType('area')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${chartType === 'area' ? 'bg-card text-foreground shadow-sheet' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    <TrendingUp className="h-3.5 w-3.5" /> Area
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartType('bar')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${chartType === 'bar' ? 'bg-card text-foreground shadow-sheet' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    <BarChart3 className="h-3.5 w-3.5" /> Bar
                  </button>
                </div>
                <div className="text-right">
                  <div className="text-[28px] font-medium leading-none tracking-[-0.01em] tabular-nums text-foreground">{totalTokens.toLocaleString()}</div>
                  <div className="mt-2 text-xs text-muted-foreground">tokens in period · <span className="">${totalCost.toFixed(2)}</span> est.</div>
                </div>
              </div>
            </div>
            <CardContent className="pt-6">
              {usageSeries.length === 0 ? (
                <EmptyState title="No usage in this period" hint="Runs from agents and the assistant appear here." />
              ) : (
                <ResponsiveContainer width="100%" height={320}>
                  {chartType === 'area' ? (
                    <AreaChart data={usageSeries} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                      <defs>
                        <linearGradient id="aiUsageBlue" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                      <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={10} minTickGap={28} tick={AXIS_TICK} />
                      <YAxis tickLine={false} axisLine={false} width={48} tick={AXIS_TICK} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v))} />
                      <Tooltip
                        cursor={{ stroke: '#2563eb', strokeOpacity: 0.25 }}
                        contentStyle={TOOLTIP_STYLE}
                        labelStyle={{ color: 'hsl(var(--muted-foreground))', fontFamily: 'var(--font-sans)', fontSize: 12 }}
                        formatter={(v) => [Number(v).toLocaleString(), 'Tokens']}
                      />
                      <Area
                        type="monotone"
                        dataKey="tokens"
                        stroke="#2563eb"
                        strokeWidth={2.25}
                        fill="url(#aiUsageBlue)"
                        dot={false}
                        activeDot={{ r: 4, strokeWidth: 0, fill: '#2563eb' }}
                      />
                    </AreaChart>
                  ) : (
                    <BarChart data={usageSeries} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                      <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                      <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={10} minTickGap={28} tick={AXIS_TICK} />
                      <YAxis tickLine={false} axisLine={false} width={48} tick={AXIS_TICK} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v))} />
                      <Tooltip
                        cursor={{ fill: 'hsl(var(--secondary))', fillOpacity: 0.6 }}
                        contentStyle={TOOLTIP_STYLE}
                        labelStyle={{ color: 'hsl(var(--muted-foreground))', fontFamily: 'var(--font-sans)', fontSize: 12 }}
                        formatter={(v) => [Number(v).toLocaleString(), 'Tokens']}
                      />
                      <Bar dataKey="tokens" fill="#2563eb" radius={[4, 4, 0, 0]} maxBarSize={28} />
                    </BarChart>
                  )}
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          <div className="mt-4 grid gap-4 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-5">
              {/* Runs by agent: a ranked list, the leader in navy */}
              <Card>
                <CardHeader className="pb-3"><CardTitle>Runs by agent</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  {rankedAgents.map((a, i) => (
                    <div key={a.agent}>
                      <div className="flex items-baseline justify-between gap-3 text-[13px]">
                        <span className="truncate text-foreground">{a.agent}</span>
                        <span className="text-xs tabular-nums text-body-foreground">{a.runs}</span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-secondary">
                        <div className={i === 0 ? 'h-full rounded-full bg-primary' : 'h-full rounded-full bg-foreground/25'} style={{ width: `${(a.runs / maxRuns) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                  {rankedAgents.length === 0 ? <p className="text-[13px] text-muted-foreground">No runs in this period</p> : null}
                </CardContent>
              </Card>

              {/* Usage across all AI models (Claude, Gemini, GPT) */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle>AI model usage</CardTitle>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {totalModelRuns} {totalModelRuns === 1 ? 'run' : 'runs'}
                    </span>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="flex h-2 overflow-hidden rounded-full bg-secondary">
                    {totalModelRuns > 0 ? (
                      modelUsageRows.map((m) =>
                        m.runs > 0 ? (
                          <div
                            key={m.family}
                            className="h-full transition-all"
                            style={{ width: `${(m.runs / totalModelRuns) * 100}%`, background: m.color }}
                            title={`${m.label}: ${m.runs} runs (${m.sharePct}%)`}
                          />
                        ) : null,
                      )
                    ) : null}
                  </div>
                  <ul className="mt-4 space-y-2.5">
                    {modelUsageRows.map((m) => (
                      <li
                        key={m.family}
                        className="flex items-center gap-3 rounded-lg border border-border/80 bg-secondary/30 px-3 py-2.5"
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-card p-1.5 shadow-sheet">
                          <img src={m.icon} alt={`${m.label} logo`} className="h-full w-full object-contain" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: m.color }} aria-hidden />
                            <span className="truncate text-[13px] font-medium text-foreground">{m.label}</span>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                m.available
                                  ? 'bg-primary/10 text-primary'
                                  : 'bg-secondary text-muted-foreground'
                              }`}
                            >
                              {m.statusBadge}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span>{m.providerLabel}</span>
                            <span aria-hidden>·</span>
                            <span className="tabular-nums">{m.runs} {m.runs === 1 ? 'run' : 'runs'}</span>
                            <span aria-hidden>·</span>
                            <span className="tabular-nums">{m.tokens.toLocaleString()} tokens</span>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="text-xs font-medium tabular-nums text-foreground">{m.sharePct}%</div>
                          <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                            ${m.cost.toFixed(2)}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </div>

            <Card className="min-w-0 lg:col-span-7 lg:self-start">
              <CardHeader className="pb-3"><CardTitle>Agent performance</CardTitle></CardHeader>
              <Table>
                <TableHeader>
                  <TableRow className="border-border bg-secondary/60 hover:bg-secondary/60">
                    <TableHead className="pl-5">Agent</TableHead>
                    <TableHead className="text-right">Runs</TableHead>
                    <TableHead className="text-right">Tokens</TableHead>
                    <TableHead className="pr-5 text-right">Est. cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {typed.usageByAgent.map((a) => (
                    <TableRow key={a.agent_name} className="border-border">
                      <TableCell className="pl-5 text-[13px] text-foreground">{a.agent_name}</TableCell>
                      <TableCell className="text-right text-xs text-body-foreground">{a.runs}</TableCell>
                      <TableCell className="text-right text-xs text-body-foreground">{Number(a.tokens).toLocaleString()}</TableCell>
                      <TableCell className="pr-5 text-right text-xs text-body-foreground">${Number(a.cost).toFixed(2)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  )
}
