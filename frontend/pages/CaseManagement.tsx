// Case Management: searchable, sortable, filterable case list with CRUD.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus, Pencil, Trash2, MoreHorizontal, FolderSearch, FolderOpen, Layers, AlertTriangle } from 'lucide-react'
import { Button } from '../lib/shadcn/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../lib/shadcn/dropdown-menu'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../lib/shadcn/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { Textarea } from '../lib/shadcn/textarea'
import { toast } from '../lib/shadcn/sonner'
import { DataTable } from '../components/DataTable'
import { LIVE_DATA } from '../lib/live'
import { PageHeader, StatusBadge, caseStatusTone, priorityTone, ErrorBlock, DemoNotice, StatStrip } from '../components/ui-bits'
import { useListCases, useCreateCase, useUpdateCase, useDeleteCase } from '../hooks/backend/cases'
import { useListUsers } from '../hooks/backend/settings'
import type { CaseListResult, CaseListRow } from '../lib/api-types'
import { CASE_STATUS_LABELS, PRIORITY_LABELS, formatDate, titleize } from '../lib/domain'

const CASE_TYPES = ['Lemon Law', 'Auto Defect', 'Warranty Dispute', 'Consumer Fraud', 'Breach of Contract']
const STATUS_OPTIONS = Object.keys(CASE_STATUS_LABELS)
const PRIORITIES = ['high', 'medium', 'low']

type CaseForm = {
  clientName: string; clientEmail: string; caseType: string; status: string; priority: string
  attorneyId: string; jurisdiction: string; description: string
  vehicleYear: string; vehicleMake: string; vehicleModel: string; vehicleVin: string
}

const emptyForm: CaseForm = {
  clientName: '', clientEmail: '', caseType: 'Lemon Law', status: 'intake', priority: 'medium',
  attorneyId: '', jurisdiction: 'California', description: '', vehicleYear: '', vehicleMake: '', vehicleModel: '', vehicleVin: '',
}

export default function CaseManagement() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const [status, setStatus] = useState(searchParams.get('status') || 'all')
  const [priority, setPriority] = useState('all')
  const [caseType, setCaseType] = useState('all')
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })

  const [dialogOpen, setDialogOpen] = useState(Boolean(searchParams.get('create')))
  const [editing, setEditing] = useState<CaseListRow | null>(null)
  const [form, setForm] = useState<CaseForm>(emptyForm)
  const [deleting, setDeleting] = useState<CaseListRow | null>(null)

  const users = useListUsers()
  const createCase = useCreateCase()
  const updateCase = useUpdateCase()
  const deleteCase = useDeleteCase()

  const load = () => cases.trigger({ pageSize: 50 })
  useEffect(() => {
    load()
    users.trigger({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    // Re-query server-side facets when filters change
    cases.trigger({ status: status === 'all' ? undefined : status, priority: priority === 'all' ? undefined : priority, caseType: caseType === 'all' ? undefined : caseType, pageSize: 50 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, priority, caseType])

  const typed = cases.data as CaseListResult | null

  const rows = useMemo(() => typed?.rows ?? [], [typed])
  const columns = useMemo<ColumnDef<CaseListRow, unknown>[]>(() => [
    {
      accessorKey: 'case_number', header: 'Case ID',
      cell: ({ row }) => <span className="whitespace-nowrap text-[13px] font-semibold text-foreground">{row.original.case_number}</span>,
    },
    { accessorKey: 'client_name', header: 'Client', cell: ({ getValue }) => <span className="block min-w-24 whitespace-normal leading-5">{getValue() as string}</span> },
    { accessorKey: 'case_type', header: 'Case type', cell: ({ getValue }) => <span className="block min-w-24 whitespace-normal leading-5 text-body-foreground">{getValue() as string}</span> },
    { accessorKey: 'vehicle', header: 'Vehicle', cell: ({ getValue }) => <span className="block min-w-20 whitespace-normal leading-5 text-muted-foreground">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'attorney_name', header: 'Attorney', cell: ({ getValue }) => <span className="block min-w-24 whitespace-normal leading-5">{(getValue() as string) ?? 'Unassigned'}</span> },
    {
      accessorKey: 'status', header: 'Status',
      cell: ({ row }) => <StatusBadge label={CASE_STATUS_LABELS[row.original.status] ?? titleize(row.original.status)} tone={caseStatusTone(row.original.status)} />,
    },
    {
      accessorKey: 'priority', header: 'Priority',
      cell: ({ row }) => <StatusBadge label={PRIORITY_LABELS[row.original.priority] ?? row.original.priority} tone={priorityTone(row.original.priority)} />,
    },
    { accessorKey: 'intake_date', header: 'Created', cell: ({ row }) => (
      <div className="whitespace-nowrap text-xs leading-5 tabular-nums">
        <div className="text-body-foreground">{formatDate(row.original.intake_date)}</div>
        <div className="text-muted-foreground">Updated {formatDate(row.original.last_updated)}</div>
      </div>
    ) },
    {
      id: 'actions', header: '', enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center justify-end gap-1">
          <Button variant="outline" size="sm" className="h-8 px-3" onClick={() => navigate(`/cases/${row.original.id}`)}>
            Open
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" aria-label={`More actions for ${row.original.case_number}`}>
              <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => startEdit(row.original)}><Pencil /> Edit case</DropdownMenuItem>
              <DropdownMenuItem className="text-destructive [&_svg]:text-destructive" onSelect={() => setDeleting(row.original)}><Trash2 /> Delete case</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ),
    },
  ], [])

  function startEdit(row: CaseListRow) {
    setEditing(row)
    setForm({
      ...emptyForm,
      clientName: row.client_name, caseType: row.case_type, status: row.status, priority: row.priority,
    })
    setDialogOpen(true)
  }

  function startCreate() {
    setEditing(null)
    setForm(emptyForm)
    setDialogOpen(true)
  }

  async function submit() {
    if (!form.clientName.trim()) {
      toast.error('Client name is required')
      return
    }
    if (editing) {
      const res = await updateCase.trigger({
        caseId: editing.id, caseType: form.caseType, status: form.status, priority: form.priority, jurisdiction: form.jurisdiction, description: form.description,
        ...(form.attorneyId ? { attorneyId: form.attorneyId === 'none' ? null : form.attorneyId } : {}),
      })
      if (res.error) { toast.error(String(res.error)); return }
      toast.success(`Case ${editing.case_number} updated`)
    } else {
      const res = await createCase.trigger({
        clientName: form.clientName, clientEmail: form.clientEmail || undefined, caseType: form.caseType,
        status: form.status, priority: form.priority, jurisdiction: form.jurisdiction, description: form.description,
        attorneyId: form.attorneyId && form.attorneyId !== 'none' ? form.attorneyId : undefined,
        vehicle: form.vehicleMake ? { year: form.vehicleYear ? Number(form.vehicleYear) : undefined, make: form.vehicleMake, model: form.vehicleModel, vin: form.vehicleVin || undefined } : undefined,
      })
      if (res.error) { toast.error(String(res.error)); return }
      toast.success(`Case ${String((res as { caseNumber?: string }).caseNumber ?? '')} created`)
    }
    setDialogOpen(false)
    load()
  }

  async function confirmDelete() {
    if (!deleting) return
    const res = await deleteCase.trigger({ caseId: deleting.id })
    if (res.error) {
      toast.error(String(res.error))
    } else {
      toast.success(`Case ${deleting.case_number} deleted`)
    }
    setDeleting(null)
    load()
  }

  const activeCount = rows.filter((r) => !['closed_won', 'closed_lost'].includes(r.status)).length

  return (
    <div>
      <PageHeader
        title="Case Management"
        subtitle="Every matter in the workspace, from intake to close"
        actions={<Button onClick={startCreate}><Plus className="h-4 w-4" /> Create case</Button>}
      />
      {LIVE_DATA ? null : <DemoNotice>All cases, clients, and vehicles in this table are fictional demonstration data.</DemoNotice>}
      <ErrorBlock message={cases.error ?? createCase.error ?? updateCase.error ?? deleteCase.error} />

      <StatStrip
        className="mb-6 sm:grid-cols-2 xl:grid-cols-4"
        items={[
          { label: 'In view', value: typed?.total ?? 0, hint: 'Matching current filters', icon: <FolderSearch /> },
          { label: 'Active', value: activeCount, hint: 'Not closed', icon: <FolderOpen /> },
          { label: 'Case types', value: typed?.facets.caseTypes.length ?? 0, hint: 'Distinct practice areas', icon: <Layers /> },
          { label: 'High priority', value: rows.filter((r) => r.priority === 'high').length, hint: 'Across filtered view', icon: <AlertTriangle /> },
        ]}
      />

      <DataTable
        columns={columns}
            data={rows}
            searchPlaceholder="Search cases"
            pageSize={10}
            emptyTitle="No cases match"
            emptyHint="Adjust the filters or create a new case."
        toolbar={
          <>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-44"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {STATUS_OPTIONS.map((s) => <SelectItem key={s} value={s}>{CASE_STATUS_LABELS[s]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={priority} onValueChange={setPriority}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Priority" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All priorities</SelectItem>
            {PRIORITIES.map((p) => <SelectItem key={p} value={p}>{PRIORITY_LABELS[p]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={caseType} onValueChange={setCaseType}>
          <SelectTrigger className="w-52"><SelectValue placeholder="Case type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All case types</SelectItem>
            {(typed?.facets.caseTypes ?? CASE_TYPES).map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
          </SelectContent>
        </Select>
          </>
        }
      />

      {/* Create / edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto bg-popover">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit case ${editing.case_number}` : 'Create new case'}</DialogTitle>
            <DialogDescription>
              {editing ? 'Update the case record. Changes are logged to the case activity history.' : 'New intake record. All demo data — nothing real is created.'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="clientName">Client name *</Label>
              <Input id="clientName" value={form.clientName} disabled={Boolean(editing)} onChange={(e) => setForm({ ...form, clientName: e.target.value })} placeholder="e.g. Jane Doe" />
            </div>
            {!editing ? (
              <div className="grid gap-2">
                <Label htmlFor="clientEmail">Client email</Label>
                <Input id="clientEmail" value={form.clientEmail} onChange={(e) => setForm({ ...form, clientEmail: e.target.value })} placeholder="client@example.com" />
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label>Case type *</Label>
                <Select value={form.caseType} onValueChange={(v) => setForm({ ...form, caseType: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{CASE_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label>Status</Label>
                <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{STATUS_OPTIONS.map((s) => <SelectItem key={s} value={s}>{CASE_STATUS_LABELS[s]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label>Priority</Label>
                <Select value={form.priority} onValueChange={(v) => setForm({ ...form, priority: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p} value={p}>{PRIORITY_LABELS[p]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label>Attorney</Label>
                <Select value={form.attorneyId} onValueChange={(v) => setForm({ ...form, attorneyId: v })}>
                  <SelectTrigger><SelectValue placeholder="Unassigned" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Unassigned</SelectItem>
                    {((users.data as { rows?: Array<{ id: string | number; name: string; role: string; active?: boolean }> } | null)?.rows ?? [])
                      .filter((u) => (u.role === 'attorney' || u.role === 'admin' || u.role === 'owner') && u.active !== false)
                      .map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="description">Case description</Label>
              <Textarea id="description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3}  placeholder="Brief summary of the matter" />
            </div>
            {!editing ? (
              <div className="rounded-md border border-border p-3">
                <div className="mb-2 text-[13px] font-medium text-muted-foreground">Vehicle (optional)</div>
                <div className="grid grid-cols-2 gap-3">
                  <Input value={form.vehicleYear} onChange={(e) => setForm({ ...form, vehicleYear: e.target.value })} placeholder="Year" />
                  <Input value={form.vehicleMake} onChange={(e) => setForm({ ...form, vehicleMake: e.target.value })} placeholder="Make" />
                  <Input value={form.vehicleModel} onChange={(e) => setForm({ ...form, vehicleModel: e.target.value })} placeholder="Model" />
                  <Input value={form.vehicleVin} onChange={(e) => setForm({ ...form, vehicleVin: e.target.value })} placeholder="VIN" />
                </div>
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={submit} disabled={createCase.loading || updateCase.loading}>
              {editing ? 'Save changes' : 'Create case'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) setDeleting(null) }}>
        <DialogContent className="bg-popover max-w-md">
          <DialogHeader>
            <DialogTitle>Delete case {deleting?.case_number}?</DialogTitle>
            <DialogDescription>
              This removes the case and its linked documents, timeline, tasks, and drafts from the demo database. Admin role required.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={deleteCase.loading}>Delete case</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
