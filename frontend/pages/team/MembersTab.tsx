// Members: invite, change role or department, suspend, reactivate, resend an
// invitation, remove. The database enforces every rule shown here; the UI
// only hides actions that would be refused (own row, owner rows for admins).
import { useMemo, useState } from 'react'
import { Ban, Building, Loader2, MailPlus, RotateCcw, Send, ShieldCheck, Trash2, UserCog, UserPlus } from 'lucide-react'
import { Avatar, AvatarFallback } from '../../lib/shadcn/avatar'
import { Button } from '../../lib/shadcn/button'
import { Card } from '../../lib/shadcn/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../lib/shadcn/dialog'
import { DropdownMenuItem, DropdownMenuSeparator } from '../../lib/shadcn/dropdown-menu'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../lib/shadcn/select'
import { toast } from '../../lib/shadcn/sonner'
import { EmptyState, FilterPills, StatusBadge } from '../../components/ui-bits'
import { teamService, type TeamMember } from '../../services/team.service'
import { memberName, type TeamData } from '../../hooks/useTeam'
import { MEMBERSHIP_STATUS_LABELS, ORG_ROLE_LABELS, ORG_ROLES } from '../../lib/roles'
import { formatDate } from '../../lib/domain'
import type { OrgRole } from '../../types/database.types'
import { ConfirmDialog, RowMenu, Td, Th, initials, type Confirmation } from './shared'

const NO_DEPARTMENT = '__none__'
const statusTone = { active: 'green', invited: 'amber', suspended: 'red' } as const

type Editing = { member: TeamMember; field: 'role' | 'department' }

export function MembersTab({ team, organizationId, myUserId, myRole }: {
  team: TeamData
  organizationId: string
  myUserId: string
  myRole: OrgRole
}) {
  const [filter, setFilter] = useState<'all' | 'active' | 'invited' | 'suspended'>('all')
  const [inviteOpen, setInviteOpen] = useState(false)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)

  const isOwner = myRole === 'owner'
  const deptName = useMemo(() => new Map(team.departments.map((d) => [d.id, d.name])), [team.departments])
  const counts = useMemo(() => ({
    all: team.members.length,
    active: team.members.filter((m) => m.status === 'active').length,
    invited: team.members.filter((m) => m.status === 'invited').length,
    suspended: team.members.filter((m) => m.status === 'suspended').length,
  }), [team.members])
  const rows = filter === 'all' ? team.members : team.members.filter((m) => m.status === filter)

  const after = async (label: string, res: { error: string | null }) => {
    if (res.error) { toast.error(res.error); return false }
    toast.success(label)
    await team.reload(['members', 'activity', 'access'])
    return true
  }

  const canManage = (m: TeamMember) => m.user_id !== myUserId && (isOwner || m.role !== 'owner')

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <FilterPills
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All', count: counts.all },
            { value: 'active', label: 'Active', count: counts.active },
            { value: 'invited', label: 'Invited', count: counts.invited },
            { value: 'suspended', label: 'Suspended', count: counts.suspended },
          ]}
        />
        <Button onClick={() => setInviteOpen(true)}><UserPlus /> Invite member</Button>
      </div>

      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <EmptyState title="No members in this view" hint="Invite colleagues by email. They join once they accept." icon={<MailPlus />} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border">
                <tr>
                  <Th>Member</Th>
                  <Th>Role</Th>
                  <Th>Department</Th>
                  <Th>Status</Th>
                  <Th>Added</Th>
                  <Th className="w-12"><span className="sr-only">Actions</span></Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => {
                  const name = memberName(m)
                  const you = m.user_id === myUserId
                  return (
                    <tr key={m.id} className="border-b border-border last:border-0">
                      <Td>
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar className="h-8 w-8"><AvatarFallback className="bg-secondary text-[11px] font-medium text-body-foreground">{initials(name)}</AvatarFallback></Avatar>
                          <div className="min-w-0">
                            <div className="truncate font-medium text-foreground">{name}{you ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span> : null}</div>
                            {m.profile?.full_name && m.profile.email ? <div className="truncate text-xs text-muted-foreground">{m.profile.email}</div> : null}
                          </div>
                        </div>
                      </Td>
                      <Td className="whitespace-nowrap text-body-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          {m.role === 'owner' || m.role === 'admin' ? <ShieldCheck className="h-3.5 w-3.5 text-gold-ink" strokeWidth={1.5} /> : null}
                          {ORG_ROLE_LABELS[m.role]}
                        </span>
                      </Td>
                      <Td className="text-body-foreground">{m.department_id ? deptName.get(m.department_id) ?? '—' : <span className="text-muted-foreground">—</span>}</Td>
                      <Td><StatusBadge label={MEMBERSHIP_STATUS_LABELS[m.status]} tone={statusTone[m.status]} /></Td>
                      <Td className="whitespace-nowrap text-muted-foreground">{formatDate(m.created_at)}</Td>
                      <Td className="text-right">
                        {canManage(m) ? (
                          <RowMenu label={`Actions for ${name}`}>
                            <DropdownMenuItem onSelect={() => setEditing({ member: m, field: 'role' })}><UserCog /> Change role</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setEditing({ member: m, field: 'department' })}><Building /> Change department</DropdownMenuItem>
                            {m.status === 'invited' ? (
                              <DropdownMenuItem onSelect={async () => {
                                const res = await teamService.resendInvitation(organizationId, m.user_id)
                                if (!res.data) toast.error(res.error ?? 'Could not resend the invitation')
                                else toast.success(res.data.emailSent ? `Invitation sent again to ${m.profile?.email ?? name}` : `${name} already has an account and will see the invitation when they sign in`)
                              }}><Send /> Resend invitation</DropdownMenuItem>
                            ) : null}
                            {m.status === 'active' ? (
                              <DropdownMenuItem onSelect={() => setConfirmation({
                                title: `Suspend ${name}?`,
                                body: 'They lose access to the workspace and every matter immediately. Their work and history stay. You can reactivate them later.',
                                action: 'Suspend',
                                destructive: true,
                                run: async () => after(`${name} suspended`, await teamService.updateMember(m.id, { status: 'suspended' })),
                              })}><Ban /> Suspend</DropdownMenuItem>
                            ) : null}
                            {m.status === 'suspended' ? (
                              <DropdownMenuItem onSelect={async () => { await after(`${name} reactivated`, await teamService.updateMember(m.id, { status: 'active' })) }}><RotateCcw /> Reactivate</DropdownMenuItem>
                            ) : null}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setConfirmation({
                              title: m.status === 'invited' ? `Cancel the invitation for ${name}?` : `Remove ${name}?`,
                              body: m.status === 'invited'
                                ? 'The invitation link stops working for this organization.'
                                : 'They lose access to this organization and are removed from every matter here. Their past work and the activity log stay. To bring them back, invite them again.',
                              action: m.status === 'invited' ? 'Cancel invitation' : 'Remove member',
                              destructive: true,
                              run: async () => after(m.status === 'invited' ? 'Invitation cancelled' : `${name} removed`, await teamService.removeMember(m.id)),
                            })}><Trash2 /> {m.status === 'invited' ? 'Cancel invitation' : 'Remove'}</DropdownMenuItem>
                          </RowMenu>
                        ) : null}
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <InviteDialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        organizationId={organizationId}
        isOwner={isOwner}
        team={team}
      />
      <EditMemberDialog editing={editing} onClose={() => setEditing(null)} isOwner={isOwner} team={team} after={after} />
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </div>
  )
}

function InviteDialog({ open, onClose, organizationId, isOwner, team }: {
  open: boolean; onClose: () => void; organizationId: string; isOwner: boolean; team: TeamData
}) {
  const [email, setEmail] = useState('')
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<OrgRole>('attorney')
  const [departmentId, setDepartmentId] = useState(NO_DEPARTMENT)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = () => { setEmail(''); setFullName(''); setRole('attorney'); setDepartmentId(NO_DEPARTMENT); setError(null) }
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const res = await teamService.invite({
      organizationId,
      email: email.trim(),
      fullName: fullName.trim() || null,
      role,
      departmentId: departmentId === NO_DEPARTMENT ? null : departmentId,
    })
    setBusy(false)
    if (!res.data) { setError(res.error ?? 'The invitation could not be sent'); return }
    toast.success(res.data.emailSent
      ? `Invitation emailed to ${email.trim()}`
      : `${email.trim()} already has an account. They will see the invitation when they sign in.`)
    await team.reload(['members', 'activity'])
    reset()
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) { reset(); onClose() } }}>
      <DialogContent className="max-w-md bg-popover">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Invite a member</DialogTitle>
            <DialogDescription>They get an email to set a password, then accept the invitation. Until then they see nothing in this organization.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {error ? <div role="alert" className="rounded-lg border border-destructive/25 bg-destructive-soft px-3 py-2.5 text-[13px] text-destructive">{error}</div> : null}
            <div className="grid gap-2">
              <Label htmlFor="inviteEmail">Work email</Label>
              <Input id="inviteEmail" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="inviteName">Full name <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Input id="inviteName" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={200} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label>Role</Label>
                <Select value={role} onValueChange={(v) => setRole(v as OrgRole)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ORG_ROLES.filter((r) => isOwner || r !== 'owner').map((r) => <SelectItem key={r} value={r}>{ORG_ROLE_LABELS[r]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label>Department</Label>
                <Select value={departmentId} onValueChange={setDepartmentId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_DEPARTMENT}>No department</SelectItem>
                    {team.departments.filter((d) => d.status === 'active').map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {role === 'owner' || role === 'admin' ? (
              <p className="text-xs leading-5 text-muted-foreground">{ORG_ROLE_LABELS[role]}s can manage members, departments, permissions and every matter.</p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => { reset(); onClose() }} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || !validEmail}>{busy ? <Loader2 className="animate-spin" /> : <Send />} Send invitation</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditMemberDialog({ editing, onClose, isOwner, team, after }: {
  editing: Editing | null
  onClose: () => void
  isOwner: boolean
  team: TeamData
  after: (label: string, res: { error: string | null }) => Promise<boolean>
}) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const m = editing?.member
  const current = editing?.field === 'role' ? m?.role ?? '' : m?.department_id ?? NO_DEPARTMENT

  const save = async () => {
    if (!m || !editing) return
    setBusy(true)
    const name = memberName(m)
    const done = editing.field === 'role'
      ? await after(`${name} is now ${ORG_ROLE_LABELS[value as OrgRole]}`, await teamService.updateMember(m.id, { role: value as OrgRole }))
      : await after(`Department updated for ${name}`, await teamService.updateMember(m.id, { department_id: value === NO_DEPARTMENT ? null : value }))
    setBusy(false)
    if (done) onClose()
  }

  return (
    <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="max-w-sm bg-popover" onOpenAutoFocus={() => setValue(current)}>
        <DialogHeader>
          <DialogTitle>{editing?.field === 'role' ? 'Change role' : 'Change department'}</DialogTitle>
          <DialogDescription>{memberName(m)}</DialogDescription>
        </DialogHeader>
        <div className="py-2">
          <Select value={value || current} onValueChange={setValue}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {editing?.field === 'role'
                ? ORG_ROLES.filter((r) => isOwner || r !== 'owner').map((r) => <SelectItem key={r} value={r}>{ORG_ROLE_LABELS[r]}</SelectItem>)
                : [<SelectItem key={NO_DEPARTMENT} value={NO_DEPARTMENT}>No department</SelectItem>,
                  ...team.departments.filter((d) => d.status === 'active' || d.id === m?.department_id).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)]}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy || !value || value === current}>{busy ? <Loader2 className="animate-spin" /> : null} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
