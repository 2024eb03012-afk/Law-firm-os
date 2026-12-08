// Info tabs for the case workspace: Overview, Client Information, Vehicle Information.
import { Card, CardContent, CardHeader, CardTitle } from '../../lib/shadcn/card'
import { StatusBadge, caseStatusTone, priorityTone, AiDisclaimer } from '../../components/ui-bits'
import { CASE_STATUS_LABELS, PRIORITY_LABELS, formatDate, formatDateTime, formatMoney, titleize } from '../../lib/domain'
import type { CaseDetail, DocumentRow, EventRow } from '../../lib/api-types'

export function CaseOverviewTab({ detail }: { detail: CaseDetail }) {
  const c = detail.case
  const events = detail.events
  const repairs = events.filter((e: EventRow) => e.event_type === 'repair_attempt')
  const defects = events.filter((e: EventRow) => e.event_type === 'defect_reported')
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Card className="md:col-span-2">
        <CardHeader className="pb-4"><CardTitle>Case summary</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm text-body-foreground">
          <p>{c.description || 'No description recorded.'}</p>
          <div className="grid grid-cols-2 gap-3 text-xs md:grid-cols-4">
            <div><div className="text-muted-foreground">Status</div><div className="mt-1"><StatusBadge label={CASE_STATUS_LABELS[c.status] ?? titleize(c.status)} tone={caseStatusTone(c.status)} /></div></div>
            <div><div className="text-muted-foreground">Priority</div><div className="mt-1"><StatusBadge label={PRIORITY_LABELS[c.priority] ?? c.priority} tone={priorityTone(c.priority)} /></div></div>
            <div><div className="text-muted-foreground">Intake</div><div className="mt-1">{formatDate(c.intake_date)}</div></div>
            <div><div className="text-muted-foreground">Jurisdiction</div><div className="mt-1">{c.jurisdiction}</div></div>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-4"><CardTitle>At a glance</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <Row label="Documents" value={String(detail.documents.length)} />
          <Row label="Timeline events" value={String(events.length)} />
          <Row label="Repair attempts" value={String(repairs.length)} />
          <Row label="Defect reports" value={String(defects.length)} />
          <Row label="Open tasks" value={String(detail.tasks.filter((t) => t.status !== 'done').length)} />
          <Row label="Communications" value={String(detail.communications.length)} />
        </CardContent>
      </Card>
      <Card className="md:col-span-3">
        <CardHeader className="pb-4"><CardTitle>Recent activity</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {detail.activity.slice(0, 5).map((a) => (
            <div key={a.id} className="flex items-baseline justify-between gap-4 text-xs">
              <span><span className="text-foreground">{a.actor}</span> <span className="text-muted-foreground">— {a.details}</span></span>
              <span className="shrink-0 text-muted-foreground">{formatDateTime(a.created_at)}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  )
}

export function ClientInfoTab({ detail }: { detail: CaseDetail }) {
  const c = detail.case
  return (
    <Card className="max-w-2xl">
      <CardHeader className="pb-4"><CardTitle>Client information</CardTitle></CardHeader>
      <CardContent className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <Field label="Name" value={c.client_name} />
        <Field label="Email" value={c.client_email ?? '—'} />
        <Field label="Phone" value={c.client_phone ?? '—'} />
        <Field label="Preferred contact" value={titleize(c.preferred_contact)} />
        <div className="sm:col-span-2"><Field label="Address" value={c.client_address ?? '—'} /></div>
        <div className="sm:col-span-2"><Field label="Notes" value={c.client_notes ?? '—'} /></div>
      </CardContent>
    </Card>
  )
}

export function VehicleInfoTab({ detail }: { detail: CaseDetail }) {
  const v = detail.vehicle
  if (!v) return <Card className="p-6 text-sm text-muted-foreground">No vehicle recorded for this case yet.</Card>
  const repairHistory = detail.events.filter((e: EventRow) => e.event_type === 'repair_attempt')
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-4"><CardTitle>Vehicle</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <Field label="Model" value={`${v.year} ${v.make} ${v.model}`} />
          <Field label="VIN" value={v.vin} mono />
          <Field label="Mileage" value={v.mileage ? `${Number(v.mileage).toLocaleString()} mi` : '—'} />
          <Field label="Purchase date" value={formatDate(v.purchase_date)} />
          <Field label="Purchase price" value={formatMoney(v.purchase_price)} />
          <Field label="Warranty status" value={v.warranty_status} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-4"><CardTitle>Repair history (from timeline)</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {repairHistory.length === 0 ? <p className="text-xs text-muted-foreground">No repair attempts recorded.</p> : repairHistory.map((e) => (
            <div key={e.id} className="rounded-md border border-border p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">{e.title}</span>
                <span className="text-muted-foreground">{formatDate(e.event_date)}</span>
              </div>
              <p className="mt-1 text-muted-foreground">{e.description}</p>
              <p className="mt-1 text-xs text-muted-foreground">Source: {e.source ?? '—'}</p>
            </div>
          ))}
          <AiDisclaimer>Repair history is assembled from the case timeline records only. Verify every entry against the source documents before relying on it.</AiDisclaimer>
        </CardContent>
      </Card>
    </div>
  )
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-0.5 text-sm text-foreground ${mono ? 'font-mono text-xs' : ''}`}>{value}</div>
    </div>
  )
}

export function docCategoryOf(d: DocumentRow): string {
  return d.category || 'Other'
}
