// Matter access: who is assigned to which matter, as lead, editor or viewer.
// Admins and members with cases.view_all see every matter anyway; everyone
// else sees only matters they are assigned to here.
import { useMemo, useState } from 'react'
import { FolderLock, Loader2, Plus, Trash2 } from 'lucide-react'
import { Button } from '../../lib/shadcn/button'
import { Card } from '../../lib/shadcn/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../lib/shadcn/dialog'
import { DropdownMenuItem, DropdownMenuSeparator } from '../../lib/shadcn/dropdown-menu'
import { Label } from '../../lib/shadcn/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../lib/shadcn/select'
import { toast } from '../../lib/shadcn/sonner'
import { EmptyState } from '../../components/ui-bits'
import { teamService, type MatterAccessRow } from '../../services/team.service'
import { memberName, type TeamData } from '../../hooks/useTeam'
import { MATTER_ROLE_LABELS, ORG_ROLE_LABELS } from '../../lib/roles'
import { formatDate } from '../../lib/domain'
import type { CaseMemberRole } from '../../types/database.types'
import { ConfirmDialog, RowMenu, Td, Th, type Confirmation } from './shared'

const MATTER_ROLES: CaseMemberRole[] = ['lead', 'editor', 'viewer']

export function MatterAccessTab({ team, organizationId }: { team: TeamData; organizationId: string }) {
  const [granting, setGranting] = useState(false)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const byUser = useMemo(() => new Map(team.members.map((m) => [m.user_id, m])), [team.members])

  const after = async (label: string, res: { error: string | null }) => {
    if (res.error) { toast.error(res.error); return false }
    toast.success(label)
    await team.reload(['access', 'activity'])
    return true
  }

  const changeRole = async (row: MatterAccessRow, role: CaseMemberRole) =>
    after(`${memberName(byUser.get(row.user_id))} is now ${MATTER_ROLE_LABELS[role].toLowerCase()} on ${row.case?.case_number}`, await teamService.changeMatterRole(row.id, role))

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[13px] leading-5 text-muted-foreground">
          Owners, admins and roles holding “view every matter” see all matters. Everyone else sees only the matters they are assigned to here.
        </p>
        <Button onClick={() => setGranting(true)} disabled={team.matters.length === 0}><Plus /> Grant access</Button>
      </div>
      <Card className="overflow-hidden">
        {team.matters.length === 0 ? (
          <EmptyState title="No matters in this organization yet" hint="Matters created in the workspace appear here, so you can assign attorneys and staff to them." icon={<FolderLock />} />
        ) : team.access.length === 0 ? (
          <EmptyState title="No one is assigned to a matter yet" hint="Grant access to give a member lead, editor or viewer rights on a matter." icon={<FolderLock />} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border">
                <tr><Th>Matter</Th><Th>Member</Th><Th>Access</Th><Th>Granted</Th><Th className="w-12"><span className="sr-only">Actions</span></Th></tr>
              </thead>
              <tbody>
                {team.access.map((row) => {
                  const m = byUser.get(row.user_id)
                  return (
                    <tr key={row.id} className="border-b border-border last:border-0">
                      <Td>
                        <div className="font-medium text-foreground">{row.case?.case_number ?? 'Matter'}</div>
                        <div className="max-w-xs truncate text-xs text-muted-foreground">{row.case?.title ?? row.case?.client_name ?? ''}</div>
                      </Td>
                      <Td>
                        <div className="text-foreground">{memberName(m)}</div>
                        {m ? <div className="text-xs text-muted-foreground">{ORG_ROLE_LABELS[m.role]}</div> : null}
                      </Td>
                      <Td className="text-body-foreground">{MATTER_ROLE_LABELS[row.role]}</Td>
                      <Td className="whitespace-nowrap text-muted-foreground">{formatDate(row.created_at)}</Td>
                      <Td className="text-right">
                        <RowMenu label={`Actions for ${memberName(m)} on ${row.case?.case_number}`}>
                          {MATTER_ROLES.filter((r) => r !== row.role).map((r) => (
                            <DropdownMenuItem key={r} onSelect={() => { void changeRole(row, r) }}>Make {MATTER_ROLE_LABELS[r].toLowerCase()}</DropdownMenuItem>
                          ))}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setConfirmation({
                            title: 'Remove matter access?',
                            body: `${memberName(m)} will no longer see ${row.case?.case_number ?? 'this matter'} unless their role grants access to every matter.`,
                            action: 'Remove access',
                            destructive: true,
                            run: async () => after('Access removed', await teamService.revokeMatterAccess(row.id)),
                          })}><Trash2 /> Remove access</DropdownMenuItem>
                        </RowMenu>
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <GrantDialog open={granting} onClose={() => setGranting(false)} team={team} organizationId={organizationId} after={after} />
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </div>
  )
}

function GrantDialog({ open, onClose, team, organizationId, after }: {
  open: boolean; onClose: () => void; team: TeamData; organizationId: string
  after: (label: string, res: { error: string | null }) => Promise<boolean>
}) {
  const [caseId, setCaseId] = useState('')
  const [userId, setUserId] = useState('')
  const [role, setRole] = useState<CaseMemberRole>('editor')
  const [busy, setBusy] = useState(false)
  const active = team.members.filter((m) => m.status === 'active')

  const save = async () => {
    setBusy(true)
    const matter = team.matters.find((c) => c.id === caseId)
    const done = await after(
      `${memberName(active.find((m) => m.user_id === userId))} added to ${matter?.case_number}`,
      await teamService.grantMatterAccess(organizationId, caseId, userId, role),
    )
    setBusy(false)
    if (done) { setCaseId(''); setUserId(''); setRole('editor'); onClose() }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="max-w-md bg-popover">
        <DialogHeader>
          <DialogTitle>Grant matter access</DialogTitle>
          <DialogDescription>Only active members can be assigned. The change is recorded in the activity log.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label>Matter</Label>
            <Select value={caseId} onValueChange={setCaseId}>
              <SelectTrigger><SelectValue placeholder="Choose a matter" /></SelectTrigger>
              <SelectContent>
                {team.matters.map((c) => <SelectItem key={c.id} value={c.id}>{c.case_number}{c.client_name ? ` · ${c.client_name}` : ''}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Member</Label>
            <Select value={userId} onValueChange={setUserId}>
              <SelectTrigger><SelectValue placeholder="Choose a member" /></SelectTrigger>
              <SelectContent>
                {active.map((m) => <SelectItem key={m.user_id} value={m.user_id}>{memberName(m)} · {ORG_ROLE_LABELS[m.role]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Access</Label>
            <Select value={role} onValueChange={(v) => setRole(v as CaseMemberRole)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="lead">Lead · edits and manages the matter team</SelectItem>
                <SelectItem value="editor">Editor · edits the matter</SelectItem>
                <SelectItem value="viewer">Viewer · reads the matter</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy || !caseId || !userId}>{busy ? <Loader2 className="animate-spin" /> : null} Grant access</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
