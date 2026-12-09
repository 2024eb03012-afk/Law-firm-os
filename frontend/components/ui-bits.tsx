// Shared presentational building blocks used across workspace pages.
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Card, CardContent } from '../lib/shadcn/card'
import { Skeleton } from '../lib/shadcn/skeleton'
import { Alert, AlertDescription, AlertTitle } from '../lib/shadcn/alert'
import { AlertTriangle, ChevronRight, Home, Info } from 'lucide-react'
import { cn } from '../lib/shadcn/utils'

// Labels arrive in Title Case from many pages; stat labels read in sentence
// case. Acronyms (AI, PDF) and case numbers stay as written.
export function sentenceCase(label: string): string {
  return label
    .split(' ')
    .map((word, i) => (i === 0 || /^[A-Z0-9]{2,}$/.test(word) ? word : word.toLowerCase()))
    .join(' ')
}

// Breadcrumb trail derived from the route, so every page gets the same one.
const SECTION_OF: Record<string, string> = {
  '/cases': 'Workspace',
  '/website-inquiry': 'Workspace',
  '/ai-case-intelligence': 'AI Work',
  '/ai-command-center': 'AI Work',
  '/documents': 'AI Work',
  '/research': 'AI Work',
  '/document-generation': 'AI Work',
  '/communications': 'AI Work',
  '/workflows': 'AI Work',
  '/approvals': 'AI Work',
  '/analytics': 'Firm',
  '/integrations': 'Firm',
  '/settings': 'Firm',
  '/team': 'Firm',
}

function Breadcrumb({ title }: { title: string }) {
  const { pathname } = useLocation()
  const root = '/' + (pathname.split('/')[1] ?? '')
  const section = SECTION_OF[root]
  return (
    <nav aria-label="Breadcrumb" className="mb-3 flex items-center gap-1.5 text-[13px] text-muted-foreground">
      <Link to="/" className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground">
        <Home className="h-3.5 w-3.5" strokeWidth={1.5} /> Home
      </Link>
      {pathname !== '/' ? (
        <>
          {section ? (
            <>
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60" strokeWidth={1.5} aria-hidden />
              <span>{section}</span>
            </>
          ) : null}
          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60" strokeWidth={1.5} aria-hidden />
          <span className="text-body-foreground" aria-current="page">{title}</span>
        </>
      ) : null}
    </nav>
  )
}

export function PageHeader({
  title, subtitle, actions, art = false,
}: { title: string; subtitle?: string | undefined; actions?: ReactNode; art?: boolean }) {
  return (
    <div className={cn('relative mb-8', art && 'min-h-[132px]')}>
      {art ? <Colonnade className="-right-2 -top-6 h-[176px] w-[min(520px,48%)] opacity-90" /> : null}
      <div className="relative flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 max-w-3xl">
          <Breadcrumb title={title} />
          <h1 className="knight-title text-[32px] leading-[1.1] text-foreground md:text-[38px]">{title}</h1>
          {subtitle ? <p className="mt-3 max-w-2xl text-[15px] leading-6 text-body-foreground">{subtitle}</p> : null}
        </div>
        {actions ? <div className="relative flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  )
}

// The moment: classical courthouse columns in stone line work, fading in from
// the right. Drawn, not an image, so it stays crisp and themable.
export function Colonnade({ className }: { className?: string }) {
  const columns = [0, 1, 2, 3, 4, 5]
  return (
    <svg
      viewBox="0 0 360 200"
      preserveAspectRatio="xMaxYMax meet"
      aria-hidden
      className={cn('knight-colonnade pointer-events-none absolute text-stone', className)}
    >
      <g fill="currentColor">
        {/* pediment */}
        <path d="M14 46 L190 8 L366 46 Z" opacity="0.32" />
        <path d="M44 42 L190 15 L336 42 Z" fill="hsl(var(--background))" opacity="0.55" />
        {/* entablature */}
        <rect x="6" y="46" width="360" height="7" opacity="0.5" />
        <rect x="10" y="55" width="352" height="9" opacity="0.32" />
        {columns.map((i) => {
          const x = 30 + i * 56
          return (
            <g key={i}>
              <rect x={x - 5} y="66" width="34" height="4" opacity="0.55" />
              <rect x={x - 2} y="70" width="28" height="4" rx="1.5" opacity="0.42" />
              <rect x={x} y="74" width="24" height="100" opacity="0.26" />
              <rect x={x + 5} y="76" width="1.4" height="96" opacity="0.45" />
              <rect x={x + 11.3} y="76" width="1.4" height="96" opacity="0.45" />
              <rect x={x + 17.6} y="76" width="1.4" height="96" opacity="0.45" />
              <rect x={x - 3} y="174" width="30" height="5" opacity="0.5" />
            </g>
          )
        })}
        {/* stylobate */}
        <rect x="4" y="180" width="364" height="6" opacity="0.42" />
        <rect x="-6" y="187" width="384" height="6" opacity="0.32" />
        <rect x="-16" y="194" width="404" height="6" opacity="0.22" />
      </g>
    </svg>
  )
}

// Icon in a soft champagne circle: used on stat cards, banners and empty states.
export function IconTile({ children, tone = 'gold', className }: { children: ReactNode; tone?: 'gold' | 'dark' | 'neutral'; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-10 w-10 shrink-0 items-center justify-center [&_svg]:h-[18px] [&_svg]:w-[18px] [&_svg]:stroke-[1.5]',
        tone === 'gold' && 'rounded-full bg-gold-soft text-gold-ink',
        tone === 'dark' && 'rounded-lg bg-primary text-gold',
        tone === 'neutral' && 'rounded-lg border border-border bg-secondary text-body-foreground',
        className,
      )}
      aria-hidden
    >
      {children}
    </span>
  )
}

type StatItem = { label: string; value: ReactNode; hint?: string | undefined; emphasis?: boolean; icon?: ReactNode }

export function KpiCard({ label, value, icon, emphasis = false }: StatItem) {
  return (
    <Card className="h-full">
      <CardContent className="h-full px-4 py-3.5">
        <Stat label={label} value={value} emphasis={emphasis} icon={icon} />
      </CardContent>
    </Card>
  )
}

// A row of stat cards. Callers set the column count through className.
export function StatStrip({ items, className }: { items: StatItem[]; className?: string }) {
  return (
    <div className={cn('grid gap-3', className)}>
      {items.map((s) => (
        <Card key={s.label} className="h-full px-4 py-3.5">
          <Stat label={s.label} value={s.value} emphasis={s.emphasis} icon={s.icon} />
        </Card>
      ))}
    </div>
  )
}

export function Stat({ label, value, emphasis = false, icon }: StatItem) {
  return (
    <div className="flex h-full items-center gap-3">
      {icon ? <IconTile className="h-9 w-9 shrink-0 [&_svg]:h-4 [&_svg]:w-4">{icon}</IconTile> : null}
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <span className="truncate text-[13px] font-medium leading-4 text-muted-foreground" title={label}>
          {sentenceCase(label)}
        </span>
        <span className={cn('mt-1 truncate font-display text-[22px] font-bold leading-none tracking-[-0.01em] tabular-nums', emphasis ? 'text-gold-ink' : 'text-foreground')}>
          {value}
        </span>
      </div>
    </div>
  )
}

// Signature: the attorney-review mark. A hollow brass square while a piece of
// AI work waits for an attorney, inked charcoal once it is logged.
export function ReviewMark({ reviewed, className }: { reviewed: boolean; className?: string }) {
  return (
    <span
      role="img"
      aria-label={reviewed ? 'Logged' : 'Awaiting attorney review'}
      title={reviewed ? 'Logged' : 'Awaiting attorney review'}
      className={cn(
        'inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] border-[1.5px]',
        reviewed ? 'border-body-foreground bg-body-foreground' : 'border-gold bg-transparent',
        className,
      )}
    />
  )
}

type Tone = 'blue' | 'green' | 'amber' | 'red' | 'slate' | 'neutral'
const TONE_PILL: Record<Tone, string> = {
  blue: 'bg-info-soft text-info',
  green: 'bg-success-soft text-success',
  amber: 'bg-warning-soft text-warning',
  red: 'bg-destructive-soft text-destructive',
  slate: 'bg-secondary text-body-foreground',
  neutral: 'bg-secondary text-muted-foreground',
}
const TONE_DOT: Record<Tone, string> = {
  blue: 'bg-info',
  green: 'bg-success',
  amber: 'bg-warning',
  red: 'bg-destructive',
  slate: 'bg-slate',
  neutral: 'bg-muted-foreground/50',
}

export function StatusBadge({ label, tone = 'neutral', className }: { label: string; tone?: Tone; className?: string }) {
  return (
    <span className={cn('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium', TONE_PILL[tone], className)}>
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', TONE_DOT[tone])} aria-hidden />
      {label}
    </span>
  )
}

export function caseStatusTone(status: string): Tone {
  switch (status) {
    case 'active': return 'green'
    case 'closed_won': return 'slate'
    case 'closed_lost': return 'neutral'
    case 'under_review': return 'amber'
    case 'demand_sent': return 'blue'
    case 'settlement_discussions': return 'blue'
    case 'litigation': return 'red'
    case 'intake': return 'slate'
    default: return 'neutral'
  }
}

export function priorityTone(priority: string): Tone {
  return priority === 'high' ? 'red' : priority === 'medium' ? 'amber' : 'neutral'
}

export function docStatusTone(status: string): Tone {
  switch (status) {
    case 'processed': return 'green'
    case 'needs_review': return 'amber'
    case 'processing': return 'blue'
    case 'failed': return 'red'
    default: return 'neutral'
  }
}

export function approvalTone(status: string): Tone {
  switch (status) {
    case 'pending':
    case 'pending_approval':
    case 'retrying':
      return 'amber'
    case 'approved':
    case 'sent':
      return 'green'
    case 'rejected':
    case 'failed':
      return 'red'
    case 'changes_requested':
    case 'sending':
      return 'blue'
    default: return 'neutral'
  }
}

// Segmented filter pills with live counts.
export function FilterPills<T extends string>({
  options, value, onChange, className, label = 'Filter',
}: {
  options: { value: T; label: string; count?: number }[]
  value: T
  onChange: (value: T) => void
  className?: string
  label?: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex flex-wrap items-center gap-2', className)}>
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cn(
              'inline-flex h-8 items-center gap-2 rounded-full border px-3.5 text-[13px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
              active
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-body-foreground shadow-sheet hover:border-foreground/20 hover:text-foreground',
            )}
          >
            {o.label}
            {o.count !== undefined ? (
              <span className={cn('tabular-nums text-xs', active ? 'text-primary-foreground/70' : 'text-muted-foreground')}>{o.count}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

// A wide context banner: dark seal tile, serif title, explanation, colonnade.
export function Banner({ icon, title, children, action, className }: {
  icon: ReactNode; title: string; children: ReactNode; action?: ReactNode; className?: string
}) {
  return (
    <Card className={cn('relative mb-6 overflow-hidden', className)}>
      <Colonnade className="-bottom-3 right-0 h-[150px] w-[min(440px,46%)] opacity-80" />
      <div className="relative flex flex-wrap items-start gap-4 p-5 md:pr-[30%]">
        <IconTile tone="dark" className="h-11 w-11">{icon}</IconTile>
        <div className="min-w-0 flex-1">
          <div className="knight-title text-[19px] leading-6 text-foreground">{title}</div>
          <div className="mt-1.5 max-w-2xl text-[13px] leading-5 text-body-foreground">{children}</div>
          {action ? <div className="mt-3">{action}</div> : null}
        </div>
      </div>
    </Card>
  )
}

export function DemoNotice({ children, title = 'Fictional demonstration data' }: { children: ReactNode; title?: string }) {
  return (
    <div className="mb-6 flex items-start gap-3 rounded-lg border border-gold/25 bg-gold-soft/70 px-4 py-3 text-[13px] leading-5">
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-gold-ink" strokeWidth={1.5} />
      <p className="text-body-foreground">
        <span className="font-medium text-foreground">{title}</span>
        <span className="mx-2 text-gold-ink/50" aria-hidden>·</span>
        {children}
      </p>
    </div>
  )
}

export function AiDisclaimer({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-gold/25 bg-gold-soft/70 px-3 py-2.5 text-xs leading-5 text-body-foreground">
      <ReviewMark reviewed={false} className="mt-[5px]" />
      <span>{children}</span>
    </div>
  )
}

export function LoadingBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2 p-5">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-8 w-full rounded-md bg-secondary" />
      ))}
    </div>
  )
}

export function ErrorBlock({ message }: { message?: string | null }) {
  if (!message) return null
  return (
    <Alert variant="destructive" className="my-4">
      <AlertTriangle className="h-4 w-4" strokeWidth={1.5} />
      <AlertTitle>Something went wrong</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

export function EmptyState({ title, hint, icon }: { title: string; hint?: string | undefined; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
      {icon ? <IconTile className="mb-2 h-12 w-12 [&_svg]:h-5 [&_svg]:w-5">{icon}</IconTile> : null}
      <div className="knight-title text-[17px] text-foreground">{title}</div>
      {hint ? <div className="max-w-sm text-[13px] leading-5 text-muted-foreground">{hint}</div> : null}
    </div>
  )
}
