// App shell: dark rail on the left, ivory top bar, and the content workspace.
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { LayoutDashboard, FolderKanban, ScanSearch, TerminalSquare, FileSearch, BookOpenText, FileText, MessagesSquare, Workflow, ShieldCheck, BarChart3, Plug, Settings as SettingsIcon, UsersRound, Bell, Search, Menu, X, LogOut, ChevronDown, Landmark } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '../lib/shadcn/avatar'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '../lib/shadcn/dropdown-menu'
import { useGetOverview } from '../hooks/backend/overview'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { useAuth } from '../auth/AuthProvider'
import { Seal } from './KnightMark'
import { ORG_ROLE_LABELS } from '../lib/roles'
import { useRetoolAccountAuth } from '../hooks/useRetoolAccountAuth'
import { cn } from '../lib/shadcn/utils'
import type { OverviewData } from '../lib/api-types'

type NavItem = { to: string; label: string; icon: typeof LayoutDashboard; adminOnly?: boolean }

const NAV_GROUPS: { label?: string; divider?: boolean; items: NavItem[] }[] = [
  {
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard },
      { to: '/cases', label: 'Case Management', icon: FolderKanban },
    ],
  },
  {
    label: 'AI Work',
    items: [
      { to: '/ai-case-intelligence', label: 'AI Case Intelligence', icon: ScanSearch },
      { to: '/ai-command-center', label: 'AI Command Center', icon: TerminalSquare },
      { to: '/documents', label: 'Document Intelligence', icon: FileSearch },
      { to: '/research', label: 'Legal Research', icon: BookOpenText },
      { to: '/document-generation', label: 'Document Generation', icon: FileText },
      { to: '/communications', label: 'Client Communications', icon: MessagesSquare },
      { to: '/workflows', label: 'Agent Workflows', icon: Workflow },
      { to: '/approvals', label: 'Approval Center', icon: ShieldCheck },
    ],
  },
  {
    divider: true,
    items: [
      { to: '/analytics', label: 'Analytics', icon: BarChart3 },
      { to: '/integrations', label: 'Integrations', icon: Plug },
      { to: '/team', label: 'Team & Access', icon: UsersRound, adminOnly: true },
      { to: '/settings', label: 'Settings', icon: SettingsIcon },
    ],
  },
]

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export default function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const location = useLocation()
  const { user, isDemo } = useCurrentUser()
  const auth = useAuth()
  const orgName = auth.activeOrganization?.name ?? 'Knight Law Group'
  const roleLabel = isDemo ? 'Workspace Demo Access' : auth.activeMembership ? ORG_ROLE_LABELS[auth.activeMembership.role] : 'No workspace access'
  // Demo mode keeps every item visible; signed in, admin pages need an admin role.
  const showAdmin = auth.status === 'disabled' || auth.isOrgAdmin
  const { logout } = useRetoolAccountAuth()
  const overview = useGetOverview({ cachePolicy: 'stale-while-revalidate' })

  useEffect(() => {
    overview.trigger({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ⌘K / Ctrl+K focuses the case search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const pendingApprovals = (overview.data as OverviewData | null)?.kpis?.pendingApprovals ?? 0

  const displayName = user?.fullName || user?.email || 'Demo User'
  const initials = displayName.split(/[\s@.]+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase()

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault()
    navigate(query.trim() ? `/cases?search=${encodeURIComponent(query.trim())}` : '/cases')
    searchRef.current?.blur()
  }

  return (
    <div className="knight-shell min-h-screen text-foreground">
      {/* Rail */}
      <aside
        className={cn(
          'knight-sidebar fixed inset-y-0 left-0 z-40 flex w-64 flex-col transition-transform duration-200 ease-knight lg:translate-x-0',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-[72px] items-center gap-3 px-5">
          <Seal />
          <div className="min-w-0 leading-tight">
            <div className="truncate font-display text-[15px] font-semibold tracking-[-0.005em] text-rail-foreground">Knight AI Workspace</div>
            <div className="mt-0.5 truncate text-xs text-rail-muted">{orgName}</div>
          </div>
          <button className="ml-auto rounded-md p-1 lg:hidden" onClick={() => setSidebarOpen(false)} aria-label="Close menu">
            <X className="h-4 w-4 text-rail-muted" strokeWidth={1.5} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4 pt-2">
          {NAV_GROUPS.map((group, gi) => (
            <div key={gi} className={cn(gi > 0 && 'mt-6', group.divider && 'border-t border-rail-border pt-5')}>
              {group.label ? <div className="mb-2 px-3 text-xs text-rail-muted">{group.label}</div> : null}
              <div className="space-y-0.5">
                {group.items.filter((item) => !item.adminOnly || showAdmin).map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        'flex h-9 items-center gap-3 rounded-lg px-3 text-[13px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60',
                        isActive
                          ? 'bg-gold/[0.16] font-medium text-[#f3e6cc] shadow-[inset_0_0_0_1px_hsl(var(--gold)/0.22)]'
                          : 'text-rail-foreground/80 hover:bg-white/[0.05] hover:text-rail-foreground',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <item.icon className={cn('h-4 w-4 shrink-0', isActive ? 'text-gold' : 'text-rail-muted')} strokeWidth={1.5} />
                        <span className="truncate">{item.label}</span>
                        {item.to === '/approvals' && pendingApprovals > 0 ? (
                          <span
                            className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-[4px] bg-gold px-1.5 text-[11px] font-semibold tabular-nums text-rail"
                            aria-label={`${pendingApprovals} awaiting attorney review`}
                          >
                            {pendingApprovals}
                          </span>
                        ) : null}
                      </>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="px-3 pb-4">
          <div className="rounded-xl border border-rail-border bg-rail-raised p-4">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gold/[0.14] text-gold">
                <Landmark className="h-4 w-4" strokeWidth={1.5} />
              </span>
              <div className="font-display text-[14px] font-semibold text-rail-foreground">Enterprise Legal AI</div>
            </div>
            <p className="mt-2.5 text-xs leading-[18px] text-rail-muted">
              Demo environment. All data is fictional; AI output requires attorney review.
            </p>
          </div>
        </div>
      </aside>

      {/* Main column */}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex h-[72px] items-center gap-4 border-b border-border bg-background px-4 md:px-8">
          <button className="lg:hidden" onClick={() => setSidebarOpen(true)} aria-label="Open menu">
            <Menu className="h-5 w-5 text-muted-foreground" strokeWidth={1.5} />
          </button>
          <form onSubmit={submitSearch} className="relative hidden max-w-xl flex-1 sm:block" role="search">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search cases, clients, or vehicles"
              aria-label="Search cases by number, client, or vehicle"
              className="h-11 w-full rounded-xl border border-border bg-card pl-11 pr-20 text-sm text-foreground shadow-sheet transition-colors duration-150 placeholder:text-muted-foreground hover:border-input focus:border-ring/60 focus:outline-none focus:ring-2 focus:ring-ring/15"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-1" aria-hidden>
              <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-border bg-secondary px-1.5 font-sans text-[11px] text-muted-foreground">{IS_MAC ? '⌘' : 'Ctrl'}</kbd>
              <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-border bg-secondary px-1.5 font-sans text-[11px] text-muted-foreground">K</kbd>
            </span>
          </form>

          <div className="ml-auto flex items-center gap-3">
            <button
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card shadow-sheet transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              onClick={() => navigate('/approvals')}
              aria-label={`${pendingApprovals} pending approvals`}
            >
              <Bell className="h-4 w-4 text-body-foreground" strokeWidth={1.5} />
              {pendingApprovals > 0 ? (
                <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-gold ring-2 ring-card" aria-hidden />
              ) : null}
            </button>

            <DropdownMenu>
              <DropdownMenuTrigger className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                <Avatar className="h-9 w-9">
                  <AvatarImage src={user?.profilePhotoUrl ?? undefined} alt={displayName} />
                  <AvatarFallback className="bg-primary text-xs font-medium text-primary-foreground">{initials}</AvatarFallback>
                </Avatar>
                <div className="hidden text-left leading-tight md:block">
                  <div className="max-w-[180px] truncate text-[13px] font-medium text-foreground">{displayName}</div>
                  <div className="text-xs text-muted-foreground">{roleLabel}</div>
                </div>
                <ChevronDown className="hidden h-4 w-4 text-muted-foreground md:block" strokeWidth={1.5} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>
                  <div className="truncate text-[13px] font-medium text-foreground">{displayName}</div>
                  {user?.email && user.email !== displayName ? <div className="truncate">{user.email}</div> : null}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => navigate('/settings')}>
                  <SettingsIcon /> Settings
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => logout()}>
                  <LogOut /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="mx-auto max-w-[1440px] px-4 py-8 md:px-8 md:py-10">
          <div key={location.pathname} className="knight-enter">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Backdrop for mobile rail */}
      {sidebarOpen ? (
        <div className="fixed inset-0 z-30 bg-[#181b20]/50 lg:hidden" onClick={() => setSidebarOpen(false)} />
      ) : null}
    </div>
  )
}
