// Executive Overview dashboard — all figures come from the demo database.
import { LIVE_DATA } from '../lib/live'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, Plus, FilePlus2, ScanSearch, FileText, Play, FolderOpen, FolderPlus, Files, ShieldCheck, CalendarClock, CircleCheck, MoreHorizontal, ChevronDown, Mail, Search, MessageSquareText, FilePen, ClipboardCheck } from 'lucide-react'
import { ScalesMark } from '../components/KnightMark'
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Skeleton } from '../lib/shadcn/skeleton'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../lib/shadcn/table'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../lib/shadcn/dropdown-menu'
import { useGetOverview } from '../hooks/backend/overview'
import { useListCases } from '../hooks/backend/cases'
import type { CaseListResult, CaseListRow, OverviewData } from '../lib/api-types'
import {
  StatStrip, StatusBadge, ReviewMark, DemoNotice, caseStatusTone, LoadingBlock, ErrorBlock, EmptyState,
  Colonnade, FilterPills, IconTile,
} from '../components/ui-bits'
import { CASE_STATUS_LABELS, PRIORITY_LABELS, AI_RUN_TYPE_LABELS, formatDate, formatDateTime, parseDay, relativeDays, titleize } from '../lib/domain'
import { cn } from '../lib/shadcn/utils'

const DOCKET_DAYS = 14
const VOLUME_PERIODS = [3, 6, 12]

const RUN_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  case_analysis: ScanSearch,
  document_summary: FileText,
  email_draft: Mail,
  research: Search,
  chat: MessageSquareText,
  document_generation: FilePen,
  case_review: ClipboardCheck,
}

// Status shares: charcoal leads, then gold, then stone steps.
const STATUS_COLORS = ['hsl(var(--chart-1))', 'hsl(var(--chart-2))', 'hsl(var(--chart-3))', 'hsl(var(--chart-4))', 'hsl(var(--chart-5))', 'hsl(var(--slate))', 'hsl(var(--info))', 'hsl(var(--border))']

const TOOLTIP_STYLE = {
  background: 'hsl(var(--popover))',
  border: '1px solid hsl(var(--border))',
  borderRadius: 8,
  boxShadow: 'var(--shadow-float)',
  fontSize: 12,
  padding: '6px 10px',
}

type FeedFilter = 'all' | 'logged' | 'awaiting'

export default function Overview() {
  const navigate = useNavigate()
  const { data, loading, error, trigger } = useGetOverview({ cachePolicy: 'stale-while-revalidate' })
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })
  const typed = data as OverviewData | null
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all')

  useEffect(() => {
    trigger({})
    cases.trigger({ pageSize: 50 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const caseResult = cases.data as CaseListResult | null
  const caseRows = (caseResult?.rows ?? []) as CaseListRow[]
  const sampled = caseResult ? caseResult.total > caseRows.length : false

  const [volumeMonths, setVolumeMonths] = useState(6)
  const today = new Date()
  const todayLabel = today.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  const hour = today.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

  const volume = useMemo(() => {
    const months = Array.from({ length: volumeMonths }, (_, i) => {
      const d = new Date(today.getFullYear(), today.getMonth() - (volumeMonths - 1 - i), 1)
      return { key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleDateString('en-US', { month: 'short' }), count: 0 }
    })
    for (const c of caseRows) {
      if (!c.intake_date) continue
      const d = parseDay(c.intake_date)
      const m = months.find((x) => x.key === `${d.getFullYear()}-${d.getMonth()}`)
      if (m) m.count += 1
    }
    return months
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseRows, volumeMonths])
  const volumeTotal = volume.reduce((s, m) => s + m.count, 0)

  const statusShare = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of caseRows) counts.set(c.status, (counts.get(c.status) ?? 0) + 1)
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([status, count], i) => ({ status, label: CASE_STATUS_LABELS[status] ?? titleize(status), count, color: STATUS_COLORS[i % STATUS_COLORS.length]! }))
  }, [caseRows])

  const feed = (typed?.aiFeed ?? []).filter((r) =>
    feedFilter === 'all' ? true : feedFilter === 'logged' ? r.status === 'completed' : r.status !== 'completed')

  const usage = typed?.usageByAgent?.length
    ? {
        tokens: typed.usageByAgent.reduce((s, r) => s + Number(r.tokens), 0),
        cost: typed.usageByAgent.reduce((s, r) => s + Number(r.cost), 0),
      }
    : null

  return (
    <div>
      {error ? <ErrorBlock message={error} /> : null}
      <section className="firm-briefing" aria-labelledby="overview-title">
        <Colonnade className="briefing-art" />
        <div className="relative">
          <p className="briefing-date">{todayLabel}</p>
          <h1 id="overview-title" className="knight-title mt-3 text-[clamp(2rem,3.4vw,3.2rem)] leading-[1.1] text-slate-900">{greeting}</h1>
          <p className="mt-3 max-w-xl text-[15px] leading-6 text-slate-700">{typed
            ? <><Link className="briefing-link" to="/approvals">{typed.kpis.pendingApprovals} pending approvals</Link> and <a className="briefing-link" href="#deadlines">{typed.deadlines.length} open deadlines</a> across active matters.</>
            : 'Loading your workspace summary…'}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button asChild className="border-0 bg-sky-600 text-white hover:bg-sky-700"><Link to="/cases?create=1"><Plus />New case</Link></Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" className="border-sky-300 bg-white/80 text-slate-900 hover:bg-white hover:text-slate-900">Quick actions <ChevronDown /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {[{ label: 'Upload documents', icon: FilePlus2, to: '/documents?upload=1' },
                  { label: 'Analyze a case', icon: ScanSearch, to: '/ai-case-intelligence' },
                  { label: 'Generate a document', icon: FileText, to: '/document-generation' },
                  { label: 'Start a workflow', icon: Play, to: '/workflows' }].map(a => <DropdownMenuItem key={a.to} onSelect={() => navigate(a.to)}><a.icon />{a.label}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </section>

      {LIVE_DATA ? null : <DemoNotice>No real client records, communications or filings are involved.</DemoNotice>}

      {/* Figures */}
      {loading && !typed ? (
        <div className="grid gap-4 overview-metrics">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[104px] rounded-xl bg-secondary" />)}
        </div>
      ) : typed ? (
        <StatStrip
          className="overview-metrics"
          items={[
            { label: 'Active cases', value: typed.kpis.activeCases, hint: `of ${typed.kpis.totalCases} in workspace`, icon: <FolderOpen /> },
            { label: 'New this month', value: typed.kpis.newCasesThisMonth, hint: 'Opened at intake', icon: <FolderPlus /> },
            { label: 'Documents', value: typed.kpis.documentsProcessed, hint: 'Uploaded and processed', icon: <Files /> },
            { label: 'Pending approvals', value: typed.kpis.pendingApprovals, hint: 'Awaiting attorney review', icon: <ShieldCheck />, emphasis: typed.kpis.pendingApprovals > 0 },
            { label: 'Open deadlines', value: typed.deadlines.length, hint: 'Across active matters', icon: <CalendarClock /> },
            { label: 'Tasks completed', value: typed.kpis.aiTasksCompleted, hint: `of ${typed.kpis.tasksTotal} tasks`, icon: <CircleCheck /> },
          ]}
        />
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        {/* Case volume */}
        <Card className="flex min-w-0 flex-col lg:col-span-8">
          <SectionHeader
            title="Case volume"
            subtitle={`${volumeTotal} new matters in the last ${volumeMonths} months${sampled ? ' · most recent 50 cases' : ''}`}
            action={<select aria-label="Case volume period" className="rounded-md border border-input bg-card px-2 py-1.5 text-xs" value={volumeMonths} onChange={event => setVolumeMonths(Number(event.target.value))}>{VOLUME_PERIODS.map(months => <option key={months} value={months}>{months} months</option>)}</select>}
          />
          {!caseResult ? <LoadingBlock rows={4} /> : (
            <div className="h-[250px] px-3 pb-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={volume} margin={{ top: 8, right: 12, bottom: 0, left: -12 }} barCategoryGap="28%">
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="0" />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }} dy={6} />
                  <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }} width={40} />
                  <Tooltip cursor={{ fill: 'hsl(var(--secondary))' }} contentStyle={TOOLTIP_STYLE} formatter={(v) => [`${v} new`, 'Cases']} />
                  <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={48}>
                    {volume.map((m, i) => (
                      <Cell key={m.key} fill={i === volume.length - 1 ? 'hsl(var(--chart-1))' : 'hsl(var(--chart-1) / .55)'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Case status */}
        <Card className="min-w-0 lg:col-span-4">
          <SectionHeader title="Case status" subtitle={sampled ? 'Most recent 50 cases' : 'All cases in the workspace'} />
          {!caseResult ? <LoadingBlock rows={4} /> : statusShare.length === 0 ? (
            <EmptyState title="No cases yet" icon={<FolderOpen />} />
          ) : (
            <div className="px-5 pb-5">
              <div className="relative mx-auto h-[150px] w-[150px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={statusShare} dataKey="count" nameKey="label" innerRadius={52} outerRadius={72} paddingAngle={1.5} stroke="none" isAnimationActive={false}>
                      {statusShare.map((s) => <Cell key={s.status} fill={s.color} />)}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-display text-[26px] font-semibold leading-none tabular-nums">{caseRows.length}</span>
                  <span className="mt-1 text-xs text-muted-foreground">cases</span>
                </div>
              </div>
              <ul className="mt-4 space-y-2">
                {statusShare.map((s) => (
                  <li key={s.status}><Link to={`/cases?status=${encodeURIComponent(s.status)}`} className="flex items-center gap-3 rounded px-1 py-0.5 text-[13px] hover:bg-secondary focus-visible:outline-primary">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: s.color }} aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-body-foreground">{s.label}</span>
                    <span className="tabular-nums text-foreground">{s.count}</span>
                    <span className="w-10 text-right tabular-nums text-muted-foreground">{Math.round((s.count / caseRows.length) * 100)}%</span>
                  </Link></li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        {/* Case activity */}
        <Card className="min-w-0 lg:col-span-7">
          <SectionHeader
            title="Case activity"
            action={<Link to="/cases" className="inline-flex items-center gap-1 text-[13px] text-body-foreground transition-colors hover:text-foreground">View all <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} /></Link>}
          />
          {!typed ? <LoadingBlock rows={4} /> : (
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <Th className="pl-5">Case</Th>
                  <Th>Client</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Last activity</Th>
                  <Th className="w-12 pr-5"><span className="sr-only">Actions</span></Th>
                </TableRow>
              </TableHeader>
              <TableBody>
                {typed.caseActivity.map((c) => (
                  <TableRow key={c.id} className="cursor-pointer border-border" onClick={() => navigate(`/cases/${c.id}`)}>
                    <TableCell className="py-3 pl-5">
                      <div className="flex items-center gap-3">
                        <IconTile tone="neutral" className="h-8 w-8 [&_svg]:h-4 [&_svg]:w-4"><FolderOpen /></IconTile>
                        <div>
                          <div className="whitespace-nowrap text-[13px] font-semibold text-foreground">{c.case_number}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">{c.case_type}</div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="py-3 text-[13px] text-foreground">{c.client}</TableCell>
                    <TableCell className="py-3">
                      <StatusBadge label={CASE_STATUS_LABELS[c.status] ?? titleize(c.status)} tone={caseStatusTone(c.status)} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap py-3 text-right text-xs text-muted-foreground">
                      {formatDateTime(c.last_updated)}
                    </TableCell>
                    <TableCell className="py-3 pr-4 text-right" onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" aria-label={`Actions for ${c.case_number}`}>
                          <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => navigate(`/cases/${c.id}`)}><FolderOpen /> Open case</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>

        {/* AI activity feed */}
        <Card className="min-w-0 lg:col-span-5">
          <SectionHeader
            title="AI activity"
            action={
              <FilterPills
                label="Filter AI activity"
                value={feedFilter}
                onChange={setFeedFilter}
                className="gap-1.5 [&_button]:h-7 [&_button]:px-2.5 [&_button]:text-xs"
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'logged', label: 'Logged' },
                  { value: 'awaiting', label: 'Awaiting review' },
                ]}
              />
            }
          />
          {!typed ? <LoadingBlock rows={4} /> : feed.length === 0 ? (
            <EmptyState title="No AI activity here" hint="Run an analysis or workflow to see activity." icon={<ScalesMark />} />
          ) : (
            <ul className="border-t border-border">
              {feed.map((r) => {
                const Icon = RUN_ICONS[r.run_type] ?? ScalesMark
                const reviewed = r.status === 'completed'
                return (
                  <li key={r.id} className="flex items-start gap-3 border-b border-border px-5 py-3.5 last:border-0">
                    <IconTile className="h-9 w-9 [&_svg]:h-4 [&_svg]:w-4"><Icon /></IconTile>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[13px]">
                        <span className="shrink-0 font-medium text-foreground">{AI_RUN_TYPE_LABELS[r.run_type] ?? titleize(r.run_type)}</span>
                        {r.case_number ? <span className="shrink-0 text-xs font-medium text-body-foreground">{r.case_number}</span> : null}
                      </div>
                      <div className="mt-0.5 truncate text-[13px] text-body-foreground" title={r.output_summary}>{r.output_summary}</div>
                      <div className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
                        <ReviewMark reviewed={reviewed} />
                        <span>{reviewed ? 'Logged' : 'Awaiting review'}</span>
                        <span aria-hidden>·</span>
                        <span className="truncate">{r.agent_name}</span>
                      </div>
                    </div>
                    <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{formatShortDate(r.created_at)}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        {/* Upcoming deadlines, with the docket strip */}
        <Card id="deadlines" style={{ scrollMarginTop: 80 }} className="min-w-0 lg:col-span-8">
          <SectionHeader
            title="Upcoming deadlines"
            action={<span className="text-xs text-muted-foreground">Next {DOCKET_DAYS} days</span>}
          />
          {!typed ? <LoadingBlock rows={4} /> : (
            <>
              <Docket deadlines={typed.deadlines} />
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <Th className="pl-5">Task</Th>
                    <Th>Case</Th>
                    <Th>Priority</Th>
                    <Th className="pr-5 text-right">Due</Th>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {typed.deadlines.map((t) => (
                    <TableRow key={t.id} className="border-border">
                      <TableCell className="py-3 pl-5 text-[13px] text-foreground">{t.title}</TableCell>
                      <TableCell className="whitespace-nowrap py-3 text-xs font-medium text-body-foreground">{t.case_number}</TableCell>
                      <TableCell className="py-3"><PriorityLabel priority={t.priority} /></TableCell>
                      <TableCell className="whitespace-nowrap py-3 pr-5 text-right">
                        <div className="text-xs text-foreground">{formatShortDate(t.due_date)}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">{relativeDays(t.due_date)}</div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </Card>

        {/* Agent performance */}
        <Card className="flex min-w-0 flex-col lg:col-span-4 lg:self-start">
          <SectionHeader title="Agent performance" />
          {!typed ? <LoadingBlock rows={4} /> : (
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <Th className="pl-5">Agent</Th>
                  <Th className="text-right">Runs</Th>
                  <Th className="text-right">Done</Th>
                  <Th className="pr-5 text-right">Review</Th>
                </TableRow>
              </TableHeader>
              <TableBody>
                {typed.agentPerformance.map((a) => (
                  <TableRow key={a.agent_name} className="border-border hover:bg-transparent">
                    <TableCell className="py-2.5 pl-5 text-[13px] text-foreground">{a.agent_name}</TableCell>
                    <TableCell className="py-2.5 text-right text-xs tabular-nums text-body-foreground">{a.total_runs}</TableCell>
                    <TableCell className="py-2.5 text-right text-xs tabular-nums text-body-foreground">{a.completed}</TableCell>
                    <TableCell className={cn('py-2.5 pr-5 text-right text-xs tabular-nums', Number(a.pending) > 0 ? 'font-medium text-gold-ink' : 'text-muted-foreground')}>
                      {a.pending}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {usage ? (
            <div className="flex items-center justify-between gap-4 border-t border-border px-5 py-3 text-xs text-muted-foreground">
              <span>Last 7 days, est.</span>
              <span className="tabular-nums">{usage.tokens.toLocaleString()} tokens · ${usage.cost.toFixed(2)}</span>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  )
}

function SectionHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-[64px] flex-wrap items-center justify-between gap-4 px-5 py-4">
      <div className="min-w-0">
        <h2 className="knight-title text-xl leading-7 text-foreground">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  )
}

function Th({ className, children }: { className?: string; children: React.ReactNode }) {
  return <TableHead className={cn('h-10 text-sm font-semibold text-body-foreground', className)}>{children}</TableHead>
}

function PriorityLabel({ priority }: { priority: string }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-[13px] text-body-foreground">
      <span
        aria-hidden
        className={cn(
          'h-1.5 w-1.5 rounded-full',
          priority === 'high' ? 'bg-gold' : priority === 'medium' ? 'bg-foreground/45' : 'bg-foreground/20',
        )}
      />
      {PRIORITY_LABELS[priority] ?? priority}
    </span>
  )
}

// A two-week docket. Each deadline sits on its day as a mark, high priority
// in brass, everything else in neutral steps.
function Docket({ deadlines }: { deadlines: OverviewData['deadlines'] }) {
  const days = useMemo(() => {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    return Array.from({ length: DOCKET_DAYS }, (_, i) => {
      const d = new Date(start)
      d.setDate(start.getDate() + i)
      const key = dayKey(d)
      return {
        key,
        date: d,
        isToday: i === 0,
        isWeekend: d.getDay() === 0 || d.getDay() === 6,
        items: deadlines.filter((t) => t.due_date && dayKey(parseDay(t.due_date)) === key),
      }
    })
  }, [deadlines])

  const later = deadlines.length - days.reduce((n, d) => n + d.items.length, 0)
  const busiest = Math.min(4, Math.max(1, ...days.map((d) => d.items.length)))

  return (
    <div className="border-y border-border bg-sidebar px-5 pb-4 pt-3">
      <div className="grid grid-cols-7 gap-1 sm:grid-cols-[repeat(14,minmax(0,1fr))]">
        {days.map((d, i) => (
          <div
            key={d.key}
            className={cn(
              'flex flex-col items-center rounded-lg px-1 py-2',
              d.isToday && 'bg-card shadow-[0_0_0_1px_hsl(var(--border)),0_1px_2px_rgba(45,38,26,0.04)]',
              i >= 7 && 'hidden sm:flex',
            )}
          >
            <span className={cn('text-xs', d.isWeekend ? 'text-muted-foreground/60' : 'text-muted-foreground')}>
              {d.date.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 2)}
            </span>
            <span className={cn('mt-1 text-[13px] tabular-nums', d.isToday || d.items.length ? 'font-semibold text-foreground' : d.isWeekend ? 'text-muted-foreground/70' : 'text-body-foreground')}>
              {d.date.getDate()}
            </span>
            <div className="mt-3 flex flex-col-reverse items-center gap-1" style={{ height: busiest * 12 - 4 }}>
              {d.items.slice(0, 4).map((t) => (
                <span
                  key={t.id}
                  title={`${t.title} · ${t.case_number} · ${PRIORITY_LABELS[t.priority] ?? t.priority}`}
                  className={cn(
                    'h-2 w-5 rounded-[2px]',
                    t.priority === 'high' ? 'bg-gold' : t.priority === 'medium' ? 'bg-foreground/40' : 'bg-foreground/15',
                  )}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-4 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-3 rounded-[2px] bg-gold" /> High</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-3 rounded-[2px] bg-foreground/40" /> Medium</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-3 rounded-[2px] bg-foreground/15" /> Low</span>
        {later > 0 ? <span className="ml-auto">{later} later</span> : null}
      </div>
    </div>
  )
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

// One date format across the page: "Dec 10". The year only when it differs.
function formatShortDate(value?: string | null): string {
  if (!value) return '—'
  const d = parseDay(value)
  if (isNaN(d.getTime())) return formatDate(value)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })
}
