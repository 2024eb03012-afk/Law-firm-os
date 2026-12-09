// App shell: dark rail on the left, ivory top bar, and the content workspace.
import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { LayoutDashboard, FolderKanban, Globe, ScanSearch, TerminalSquare, FileSearch, BookOpenText, BookMarked, FileText, MessagesSquare, Workflow, ShieldCheck, BarChart3, Plug, Settings as SettingsIcon, UsersRound, Bell, Menu, X, LogOut, ChevronDown, Landmark } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '../lib/shadcn/avatar'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '../lib/shadcn/dropdown-menu'
import { useGetOverview } from '../hooks/backend/overview'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { useAuth } from '../auth/AuthProvider'
import { WorkspaceSearch } from './WorkspaceSearch'
import { ORG_ROLE_LABELS } from '../lib/roles'
import { useRetoolAccountAuth } from '../hooks/useRetoolAccountAuth'
import { cn } from '../lib/shadcn/utils'
import legalAiLogo from '../assets/legal-ai-logo.png'
import type { OverviewData } from '../lib/api-types'

type NavItem = { to: string; label: string; icon: typeof LayoutDashboard; adminOnly?: boolean }

const NAV_GROUPS: { label?: string; divider?: boolean; items: NavItem[] }[] = [
  {
    label: 'Workspace',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard },
      { to: '/cases', label: 'Case Management', icon: FolderKanban },
      { to: '/website-inquiry', label: 'Website Inquiry', icon: Globe },
    ],
  },
  {
    label: 'Practice tools',
    items: [
      { to: '/ai-case-intelligence', label: 'AI Case Intelligence', icon: ScanSearch },
      { to: '/ai-command-center', label: 'AI Command Center', icon: TerminalSquare },
      { to: '/documents', label: 'Document Intelligence', icon: FileSearch },
      { to: '/research', label: 'Legal Research', icon: BookOpenText },
      { to: '/knowledge', label: 'Knowledge Base', icon: BookMarked },
      { to: '/document-generation', label: 'Document Generation', icon: FileText },
      { to: '/communications', label: 'Client Communications', icon: MessagesSquare },
      { to: '/workflows', label: 'Agent Workflows', icon: Workflow },
      { to: '/approvals', label: 'Approval Center', icon: ShieldCheck },
    ],
  },
  {
    divider: true,
    label: 'Administration',
    items: [
      { to: '/analytics', label: 'Analytics', icon: BarChart3 },
      { to: '/integrations', label: 'Integrations', icon: Plug },
      { to: '/team', label: 'Team & Access', icon: UsersRound, adminOnly: true },
      { to: '/settings', label: 'Settings', icon: SettingsIcon },
    ],
  },
]


export default function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()
  const { user, isDemo } = useCurrentUser()
  const auth = useAuth()
  const orgName = auth.activeOrganization?.name ?? 'Legal AI OS'
  const roleLabel = isDemo ? 'Demo workspace' : auth.activeMembership ? ORG_ROLE_LABELS[auth.activeMembership.role] : 'No workspace access'
  // Demo mode keeps every item visible; signed in, admin pages need an admin role.
  const showAdmin = auth.status === 'disabled' || auth.isOrgAdmin
  const { logout } = useRetoolAccountAuth()
  const overview = useGetOverview({ cachePolicy: 'stale-while-revalidate' })

  useEffect(() => {
    overview.trigger({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pendingApprovals = (overview.data as OverviewData | null)?.kpis?.pendingApprovals ?? 0

  const displayName = user?.fullName || user?.email || 'Demo User'
  const initials = displayName.split(/[\s@.]+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase()

  return (
    <div className="knight-shell min-h-screen text-foreground">
      {/* Rail */}
      <aside
        className={cn(
          'knight-sidebar fixed inset-y-0 left-0 z-40 flex w-64 flex-col transition-transform duration-200 ease-knight lg:translate-x-0',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-[72px] items-center gap-3 border-b border-white/10 px-5">
          <Link
            to="/"
            onClick={() => setSidebarOpen(false)}
            className="group min-w-0 flex-1 rounded-md py-1 leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/60"
          >
            <div className="flex items-center gap-2.5 truncate font-display text-[20px] font-extrabold tracking-[-0.03em] text-white transition-transform duration-200 group-hover:translate-x-0.5">
              <img
                src={legalAiLogo}
                alt="Legal AI OS logo"
                className="h-9 w-9 shrink-0 object-contain transition-transform duration-200 group-hover:scale-105"
              />
              <span>Legal AI</span>
              <span className="rounded border border-blue-400/40 bg-blue-500/20 px-1.5 py-0.5 font-sans text-[12px] font-bold uppercase tracking-[0.08em] text-blue-200 transition-colors duration-200 group-hover:border-blue-400/70 group-hover:bg-blue-500/30 group-hover:text-white">
                OS
              </span>
            </div>
          </Link>
          <button className="ml-auto rounded-md p-1 lg:hidden" onClick={() => setSidebarOpen(false)} aria-label="Close menu">
            <X className="h-4 w-4 text-rail-muted" strokeWidth={1.5} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4 pt-2">
          {NAV_GROUPS.map((group, gi) => (
            <div key={gi} className={cn(gi > 0 && 'mt-6', group.divider && 'border-t border-rail-border pt-5')}>
              {group.label ? <div className="mb-2 px-3 text-xs font-bold uppercase tracking-[.08em] text-rail-muted">{group.label}</div> : null}
              <div className="space-y-0.5">
                {group.items.filter((item) => !item.adminOnly || showAdmin).map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        'flex h-9 items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/60',
                        isActive
                          ? 'bg-[#222222] font-bold text-white shadow-[inset_3px_0_0_#ffffff]'
                          : 'font-medium text-white/80 hover:bg-white/[0.06] hover:text-white',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <item.icon className={cn('h-4 w-4 shrink-0', isActive ? 'text-white' : 'text-white/70')} strokeWidth={1.5} />
                        <span className="truncate">{item.label}</span>
                        {item.to === '/approvals' && pendingApprovals > 0 ? (
                          <span
                            className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-[4px] bg-gold px-1.5 text-[11px] font-semibold tabular-nums text-white"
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
              <div className="font-display text-[14px] font-semibold text-rail-foreground">Workspace information</div>
            </div>
            <p className="mt-2.5 text-xs leading-[18px] text-rail-muted">
              {isDemo ? 'Demo workspace with fictional records. ' : ''}AI output requires attorney review.
            </p>
          </div>
        </div>
      </aside>

      {/* Main column */}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border bg-card px-4 md:px-8">
          <button className="lg:hidden" onClick={() => setSidebarOpen(true)} aria-label="Open menu">
            <Menu className="h-5 w-5 text-muted-foreground" strokeWidth={1.5} />
          </button>
          <div className="hidden min-w-0 items-center gap-2 text-[13px] md:flex">
            <Landmark size={15} className="text-primary" /><span className="truncate text-muted-foreground">{orgName}</span>
            <span aria-hidden className="text-muted-foreground">/</span>
            <span className="truncate font-medium">{NAV_GROUPS.flatMap(group => group.items).find(item => item.to === location.pathname)?.label ?? 'Case detail'}</span>
          </div>
          <div className="ml-auto"><WorkspaceSearch destinations={NAV_GROUPS.flatMap(group => group.items).filter(item => !item.adminOnly || showAdmin)} /></div>

          <div className="flex items-center gap-2">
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
        <main className="mx-auto max-w-[1440px] px-4 py-5 md:px-7 md:py-7">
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
