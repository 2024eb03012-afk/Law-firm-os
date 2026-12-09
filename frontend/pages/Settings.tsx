// Settings: workspace users, roles, governance and data-retention posture.
import { LIVE_DATA } from '../lib/live'
import { Link } from 'react-router-dom'
import { useEffect } from 'react'
import { ShieldCheck, Database, Lock, Check, Users, Scale, KeyRound } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../lib/shadcn/table'
import { StatusBadge, PageHeader, DemoNotice, LoadingBlock, ErrorBlock, StatStrip } from '../components/ui-bits'
import { useListUsers } from '../hooks/backend/settings'
import type { UserRow } from '../lib/api-types'
import { formatDate, titleize } from '../lib/domain'

const ROLE_TONES: Record<string, 'blue' | 'green' | 'amber' | 'slate'> = {
  admin: 'blue', attorney: 'green', paralegal: 'amber', operations_manager: 'slate',
}

const PERMISSION_MATRIX: Array<{ capability: string; admin: boolean; attorney: boolean; paralegal: boolean; ops: boolean }> = [
  { capability: 'View cases & documents', admin: true, attorney: true, paralegal: true, ops: true },
  { capability: 'Create / edit cases', admin: true, attorney: true, paralegal: true, ops: true },
  { capability: 'Delete cases', admin: true, attorney: false, paralegal: false, ops: false },
  { capability: 'Run AI agents & workflows', admin: true, attorney: true, paralegal: true, ops: true },
  { capability: 'Resolve approvals', admin: true, attorney: true, paralegal: false, ops: false },
  { capability: 'Approve consequential external actions', admin: true, attorney: true, paralegal: false, ops: false },
  { capability: 'Manage integrations', admin: true, attorney: false, paralegal: false, ops: false },
]

export default function Settings() {
  const users = useListUsers({ cachePolicy: 'stale-while-revalidate' })

  useEffect(() => { users.trigger({}) /* eslint-disable-line react-hooks/exhaustive-deps */ }, [])
  const rows = ((users.data as { rows?: UserRow[] } | null)?.rows ?? []) as UserRow[]

  return (
    <div>
      <PageHeader
        title="Settings"
        subtitle="Workspace users, role-based access, and governance posture for the demo environment."
      />
      {LIVE_DATA ? (
        <DemoNotice title="Access is enforced by the database">
          Each member's role and permissions come from your organization. Owners and admins change them in <Link to="/team" className="font-medium text-gold-ink hover:underline">Team &amp; Access</Link>.
        </DemoNotice>
      ) : (
        <DemoNotice>
          Role-based access is enforced in backend functions (e.g. only admins delete cases; only attorneys resolve approvals). Org users not present in the fictional users table receive admin access for the demo.
        </DemoNotice>
      )}
      <ErrorBlock message={users.error} />

      <StatStrip
        className="mb-6 grid-cols-1 sm:grid-cols-3"
        items={[
          { label: 'Users', value: rows.length, hint: LIVE_DATA ? 'Members of your organization' : 'Fictional demo team', icon: <Users /> },
          { label: 'Attorneys', value: rows.filter((r) => r.role === 'attorney' || r.role === 'admin').length, hint: 'Can resolve approvals', icon: <Scale /> },
          { label: 'Roles', value: 4, hint: 'Admin, attorney, paralegal, ops', icon: <KeyRound /> },
        ]}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-4"><CardTitle>Workspace users</CardTitle></CardHeader>
          <CardContent className="px-0">
            {!users.data && users.loading ? <LoadingBlock rows={5} /> : (
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="pl-6">Name</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead className="pr-6">Since</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((u) => (
                    <TableRow key={u.id} className="border-border">
                      <TableCell className="pl-6">
                        <div className="text-sm">{u.name}</div>
                        <div className="text-xs text-muted-foreground">{u.email} · {u.title}</div>
                      </TableCell>
                      <TableCell><StatusBadge label={titleize(u.role)} tone={ROLE_TONES[u.role] ?? 'neutral'} /></TableCell>
                      <TableCell className="whitespace-nowrap pr-6 text-[13px] text-muted-foreground">{formatDate(u.created_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          {LIVE_DATA ? null : (<Card>
            <CardHeader className="pb-4"><CardTitle>Role permission matrix</CardTitle></CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="pl-6">Capability</TableHead>
                    <TableHead>Admin</TableHead>
                    <TableHead>Attorney</TableHead>
                    <TableHead>Paralegal</TableHead>
                    <TableHead className="pr-6">Ops Mgr</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {PERMISSION_MATRIX.map((p) => (
                    <TableRow key={p.capability} className="border-border">
                      <TableCell className="pl-6 text-xs">{p.capability}</TableCell>
                      <TableCell><Dot ok={p.admin} /></TableCell>
                      <TableCell><Dot ok={p.attorney} /></TableCell>
                      <TableCell><Dot ok={p.paralegal} /></TableCell>
                      <TableCell className="pr-6"><Dot ok={p.ops} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>)}

          <Card>
            <CardHeader className="pb-4"><CardTitle>Governance & data handling</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p className="flex gap-2"><Database className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /> All data lives in the workspace database; every mutation writes an activity log entry with actor, action, and timestamp.</p>
              <p className="flex gap-2"><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /> AI provider credentials are stored server-side by the Retool-managed provider — no keys appear in frontend code.</p>
              <p className="flex gap-2"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /> Human approval gates: emails, legal drafts, analyses, and workflow actions cannot execute consequential steps without an attorney decision.</p>
              <p className="flex gap-2"><Database className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /> Retention: demo records can be fully reset by re-seeding the workspace database; document binaries are never persisted in the demo.</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

function Dot({ ok }: { ok: boolean }) {
  return ok
    ? <span className="inline-flex text-foreground" role="img" aria-label="Allowed" title="Allowed"><Check className="h-4 w-4" strokeWidth={1.75} /></span>
    : <span className="text-muted-foreground/50" aria-label="Not allowed" title="Not allowed">—</span>
}
