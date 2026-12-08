// Analytics: demo-estimate dashboards with charts and filters.
import { useEffect, useState } from 'react'
import { Download, FolderOpen, UserCheck, Workflow, CircleDollarSign, ShieldCheck, Clock, Timer, XCircle } from 'lucide-react'
import { ScalesMark } from '../components/KnightMark'
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../lib/shadcn/table'
import { toast } from '../lib/shadcn/sonner'
import { PageHeader, StatStrip, DemoNotice, LoadingBlock, ErrorBlock, EmptyState } from '../components/ui-bits'
import { useGetAnalytics } from '../hooks/backend/analytics'
import { useListCases } from '../hooks/backend/cases'
import type { AnalyticsData, CaseListResult } from '../lib/api-types'

// Navy leads; further models step down the stone ramp.
const MODEL_COLORS = ['hsl(var(--chart-1))', 'hsl(var(--chart-2))', 'hsl(var(--chart-3))', 'hsl(var(--chart-4))', 'hsl(var(--chart-5))']
const AXIS_TICK = { fontSize: 12, fill: 'hsl(var(--muted-foreground))', fontFamily: "'IBM Plex Mono', monospace" }
const TOOLTIP_STYLE = {
  background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 8,
  boxShadow: 'var(--shadow-float)', fontSize: 13, padding: '8px 12px',
}

export default function Analytics() {
  const [days, setDays] = useState('30')
  const [caseType, setCaseType] = useState('all')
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

  const usageSeries = (typed?.usageByDay ?? []).map((d) => ({
    date: new Date(`${d.usage_date.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    tokens: Number(d.tokens),
    cost: Math.round(Number(d.cost) * 1000) / 1000,
  }))
  const agentSeries = (typed?.usageByAgent ?? []).map((a) => ({ agent: a.agent_name.replace(' Agent', ''), runs: Number(a.runs) }))
  const modelSeries = (typed?.modelSplit ?? []).map((m) => ({ name: m.model, value: Number(m.runs) }))
  const totalModelRuns = Math.max(1, modelSeries.reduce((n, m) => n + m.value, 0))
  const rankedAgents = [...agentSeries].sort((a, b) => b.runs - a.runs)
  const maxRuns = Math.max(1, ...rankedAgents.map((a) => a.runs))
  const totalTokens = usageSeries.reduce((n, d) => n + d.tokens, 0)
  const totalCost = usageSeries.reduce((n, d) => n + d.cost, 0)

  const exportReport = () => {
    if (!typed) return
    const lines = [
      'Knight AI Workspace — Analytics Report (DEMO ESTIMATES)',
      `Period: last ${days} days | Case type: ${caseType}`,
      '',
      ...Object.entries(typed.kpis).map(([k, v]) => `${k}: ${v}`),
      '',
      'Usage by agent:',
      ...typed.usageByAgent.map((a) => `  ${a.agent_name}: ${a.runs} runs, ${a.tokens} tokens, $${Number(a.cost).toFixed(4)}`),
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
              { label: 'Human review rate', value: `${typed.kpis.humanReviewRate}%`, hint: 'Share of tasks closed by people', icon: <UserCheck /> },
              { label: 'Workflow success', value: `${typed.kpis.workflowSuccessRate}%`, hint: 'Completed of all executions', icon: <Workflow /> },
              { label: 'Est. AI cost per case', value: `$${typed.kpis.estCostPerCase.toFixed(2)}`, hint: 'Demo model estimate', icon: <CircleDollarSign /> },
            ]}
          />
          <StatStrip
            className="mt-4 sm:grid-cols-2 xl:grid-cols-4"
            items={[
              { label: 'Pending approvals', value: typed.kpis.pendingApprovals, hint: 'Runs awaiting sign-off', emphasis: typed.kpis.pendingApprovals > 0, icon: <ShieldCheck /> },
              { label: 'Est. hours saved', value: typed.kpis.estHoursSaved, hint: '0.35h per run, demo estimate', icon: <Clock /> },
              { label: 'Avg. document processing', value: `${typed.kpis.avgDocProcessingHours}h`, hint: 'Modeled demo estimate', icon: <Timer /> },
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
              <div className="text-right">
                <div className="text-[28px] font-medium leading-none tracking-[-0.01em] tabular-nums text-foreground">{totalTokens.toLocaleString()}</div>
                <div className="mt-2 text-xs text-muted-foreground">tokens in period · <span className="">${totalCost.toFixed(2)}</span> est.</div>
              </div>
            </div>
            <CardContent className="pt-6">
              {usageSeries.length === 0 ? (
                <EmptyState title="No usage in this period" hint="Runs from agents and the assistant appear here." />
              ) : (
                <ResponsiveContainer width="100%" height={320}>
                  <AreaChart data={usageSeries} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                    <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={10} minTickGap={32} tick={AXIS_TICK} />
                    <YAxis tickLine={false} axisLine={false} width={48} tick={AXIS_TICK} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v))} />
                    <Tooltip
                      cursor={{ stroke: 'hsl(var(--foreground))', strokeOpacity: 0.15 }}
                      contentStyle={TOOLTIP_STYLE}
                      labelStyle={{ color: 'hsl(var(--muted-foreground))', fontFamily: 'var(--font-sans)', fontSize: 12 }}
                      formatter={(v) => [Number(v).toLocaleString(), 'Tokens']}
                    />
                    <Area type="monotone" dataKey="tokens" stroke="hsl(var(--chart-1))" strokeWidth={1.75} fill="hsl(var(--chart-1))" fillOpacity={0.06} activeDot={{ r: 3.5, strokeWidth: 0, fill: 'hsl(var(--chart-1))' }} />
                  </AreaChart>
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

              {/* Model usage: one stacked bar */}
              <Card>
                <CardHeader className="pb-3"><CardTitle>Model usage</CardTitle></CardHeader>
                <CardContent>
                  <div className="flex h-2 overflow-hidden rounded-full bg-secondary">
                    {modelSeries.map((m, i) => (
                      <div key={m.name} className="h-full" style={{ width: `${(m.value / totalModelRuns) * 100}%`, background: MODEL_COLORS[i % MODEL_COLORS.length] }} title={`${m.name}: ${m.value} runs`} />
                    ))}
                  </div>
                  <ul className="mt-4 space-y-2">
                    {modelSeries.map((m, i) => (
                      <li key={m.name} className="flex items-center gap-2 text-[13px]">
                        <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: MODEL_COLORS[i % MODEL_COLORS.length] }} aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-xs text-body-foreground">{m.name}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{Math.round((m.value / totalModelRuns) * 100)}%</span>
                      </li>
                    ))}
                    {modelSeries.length === 0 ? <li className="text-[13px] text-muted-foreground">No model runs in this period</li> : null}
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
