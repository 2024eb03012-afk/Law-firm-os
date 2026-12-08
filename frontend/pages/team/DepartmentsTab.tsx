// Departments: create, rename, archive, delete. Deleting a department leaves
// its members in place with no department.
import { useMemo, useState } from 'react'
import { Archive, ArchiveRestore, Building2, Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '../../lib/shadcn/button'
import { Card } from '../../lib/shadcn/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../lib/shadcn/dialog'
import { DropdownMenuItem, DropdownMenuSeparator } from '../../lib/shadcn/dropdown-menu'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'
import { Textarea } from '../../lib/shadcn/textarea'
import { toast } from '../../lib/shadcn/sonner'
import { EmptyState, StatusBadge } from '../../components/ui-bits'
import { teamService } from '../../services/team.service'
import type { TeamData } from '../../hooks/useTeam'
import type { Department } from '../../types/database.types'
import { ConfirmDialog, RowMenu, Td, Th, type Confirmation } from './shared'

export function DepartmentsTab({ team, organizationId }: { team: TeamData; organizationId: string }) {
  const [editing, setEditing] = useState<Department | 'new' | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const memberCount = useMemo(() => {
    const counts = new Map<string, number>()
    for (const m of team.members) if (m.department_id && m.status !== 'suspended') counts.set(m.department_id, (counts.get(m.department_id) ?? 0) + 1)
    return counts
  }, [team.members])

  const after = async (label: string, res: { error: string | null }) => {
    if (res.error) { toast.error(res.error); return false }
    toast.success(label)
    await team.reload(['departments', 'members', 'activity'])
    return true
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">Group members by practice area or team. Departments organize people; matter access is granted separately.</p>
        <Button onClick={() => setEditing('new')}><Plus /> New department</Button>
      </div>
      <Card className="overflow-hidden">
        {team.departments.length === 0 ? (
          <EmptyState title="No departments yet" hint="Create one, such as Lemon Law Litigation or Intake, then assign members to it." icon={<Building2 />} />
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-border">
              <tr><Th>Department</Th><Th>Members</Th><Th>Status</Th><Th className="w-12"><span className="sr-only">Actions</span></Th></tr>
            </thead>
            <tbody>
              {team.departments.map((d) => (
                <tr key={d.id} className="border-b border-border last:border-0">
                  <Td>
                    <div className="font-medium text-foreground">{d.name}</div>
                    {d.description ? <div className="mt-0.5 max-w-xl text-xs leading-5 text-muted-foreground">{d.description}</div> : null}
                  </Td>
                  <Td className="tabular-nums text-body-foreground">{memberCount.get(d.id) ?? 0}</Td>
                  <Td><StatusBadge label={d.status === 'active' ? 'Active' : 'Archived'} tone={d.status === 'active' ? 'green' : 'slate'} /></Td>
                  <Td className="text-right">
                    <RowMenu label={`Actions for ${d.name}`}>
                      <DropdownMenuItem onSelect={() => setEditing(d)}><Pencil /> Edit</DropdownMenuItem>
                      {d.status === 'active' ? (
                        <DropdownMenuItem onSelect={async () => { await after(`${d.name} archived`, await teamService.updateDepartment(d.id, { status: 'archived' })) }}><Archive /> Archive</DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem onSelect={async () => { await after(`${d.name} restored`, await teamService.updateDepartment(d.id, { status: 'active' })) }}><ArchiveRestore /> Restore</DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setConfirmation({
                        title: `Delete ${d.name}?`,
                        body: `${memberCount.get(d.id) ?? 0} member(s) will have no department. Their roles and matter access do not change.`,
                        action: 'Delete department',
                        destructive: true,
                        run: async () => after(`${d.name} deleted`, await teamService.deleteDepartment(d.id)),
                      })}><Trash2 /> Delete</DropdownMenuItem>
                    </RowMenu>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <DepartmentDialog editing={editing} onClose={() => setEditing(null)} organizationId={organizationId} after={after} />
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
    </div>
  )
}

function DepartmentDialog({ editing, onClose, organizationId, after }: {
  editing: Department | 'new' | null
  onClose: () => void
  organizationId: string
  after: (label: string, res: { error: string | null }) => Promise<boolean>
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const isNew = editing === 'new'

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editing) return
    setBusy(true)
    const done = isNew
      ? await after(`${name.trim()} created`, await teamService.createDepartment(organizationId, name, description))
      : await after('Department updated', await teamService.updateDepartment(editing.id, { name: name.trim(), description: description.trim() || null }))
    setBusy(false)
    if (done) onClose()
  }

  return (
    <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent
        className="max-w-md bg-popover"
        onOpenAutoFocus={() => {
          setName(editing && editing !== 'new' ? editing.name : '')
          setDescription(editing && editing !== 'new' ? editing.description ?? '' : '')
        }}
      >
        <form onSubmit={save}>
          <DialogHeader>
            <DialogTitle>{isNew ? 'New department' : 'Edit department'}</DialogTitle>
            <DialogDescription>Visible to every member of the organization.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="deptName">Name</Label>
              <Input id="deptName" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="deptDescription">Description <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Textarea id="deptDescription" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={500} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || !name.trim()}>{busy ? <Loader2 className="animate-spin" /> : null} {isNew ? 'Create' : 'Save'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
