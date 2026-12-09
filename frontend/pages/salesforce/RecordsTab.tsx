// Browse and search Salesforce accounts, contacts and leads, open a record,
// and propose changes to the fields an administrator opened for updates.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Cloud, ExternalLink, Loader2, Search } from 'lucide-react'
import { Card } from '../../lib/shadcn/card'
import { Button } from '../../lib/shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../lib/shadcn/dialog'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../lib/shadcn/select'
import { Textarea } from '../../lib/shadcn/textarea'
import { toast } from '../../lib/shadcn/sonner'
import { EmptyState, FilterPills, LoadingBlock } from '../../components/ui-bits'
import { formatDateTime } from '../../lib/domain'
import { SF_OBJECTS, salesforceService, type SfField, type SfObject, type SfObjectSummary, type SfRecord } from '../../services/salesforce.service'
import type { SalesforceData } from '../../hooks/useSalesforce'
import { Td, Th } from '../team/shared'

const COLUMNS: Record<SfObject, string[]> = {
  Account: ['Name', 'Type', 'Industry', 'Phone', 'BillingCity'],
  Contact: ['Name', 'Email', 'Phone', 'Title', 'MailingCity'],
  Lead: ['Name', 'Company', 'Email', 'Status', 'LeadSource'],
}

export function show(value: unknown, field?: SfField): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (field?.type === 'datetime' && typeof value === 'string') return formatDateTime(value)
  return String(value)
}

export function RecordsTab({ sf, organizationId }: { sf: SalesforceData; organizationId: string }) {
  const cfg = sf.connection?.config ?? {}
  const available = SF_OBJECTS.filter((o) => cfg.objects?.[o]?.queryable)
  const [object, setObject] = useState<SfObject>(available[0] ?? 'Account')
  const [query, setQuery] = useState('')
  const [searched, setSearched] = useState<string | null>(null)
  const [rows, setRows] = useState<SfRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<{ object: SfObject; id: string } | null>(null)
  const connected = sf.connection?.status === 'connected'

  const load = useCallback(async () => {
    if (!connected || !available.includes(object)) return
    setLoading(true)
    setError(null)
    const res = searched
      ? await salesforceService.search(organizationId, searched, [object])
      : await salesforceService.list(organizationId, object, 50)
    setLoading(false)
    if (res.error !== null) { setError(res.error); setRows([]); return }
    setRows(res.data.records)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId, object, searched, connected, available.join()])

  useEffect(() => { void load() }, [load])

  if (!connected) {
    return <Card><EmptyState title="Salesforce is not connected" hint={sf.access.manage ? 'Set it up on the Connection tab.' : 'An administrator needs to connect your firm’s Salesforce org first.'} icon={<Cloud />} /></Card>
  }
  if (!available.length) {
    return <Card><EmptyState title="No supported objects are available" hint="The connected Salesforce user cannot read accounts, contacts or leads. Ask your Salesforce administrator to check its permissions, then re-inspect." icon={<Cloud />} /></Card>
  }
  const summary = cfg.objects![object]!
  const cols = COLUMNS[object].filter((c) => summary.fields.some((f) => f.name === c))

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <FilterPills<SfObject>
          label="Salesforce object"
          value={object}
          onChange={(o) => { setObject(o); setRows([]) }}
          options={available.map((o) => ({ value: o, label: cfg.objects![o]!.label + 's' }))}
        />
        <form className="flex w-full max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); const q = query.trim(); setSearched(q.length >= 2 ? q : null) }}>
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${summary.label.toLowerCase()}s`} aria-label="Search Salesforce" />
          <Button type="submit" variant="outline" disabled={!summary.searchable} title={summary.searchable ? undefined : 'This object cannot be searched through this connection'}><Search className="h-4 w-4" strokeWidth={1.5} /> Search</Button>
          {searched ? <Button type="button" variant="ghost" onClick={() => { setQuery(''); setSearched(null) }}>Clear</Button> : null}
        </form>
      </div>
      <Card className="overflow-hidden">
        {loading ? <LoadingBlock rows={6} /> : error ? (
          <div className="p-5 text-[13px] text-destructive">{error}</div>
        ) : !rows.length ? (
          <EmptyState title={searched ? 'No matches' : `No ${summary.label.toLowerCase()}s`} hint={searched ? 'Salesforce search matches whole words and can take a few minutes to include new records.' : undefined} icon={<Search />} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border"><tr>{cols.map((c) => <Th key={c}>{summary.fields.find((f) => f.name === c)?.label ?? c}</Th>)}<Th>Last modified</Th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.Id} className="cursor-pointer border-b border-border last:border-0 hover:bg-secondary/50" onClick={() => setOpen({ object, id: r.Id })}>
                    {cols.map((c, i) => <Td key={c} className={i === 0 ? 'text-foreground' : 'text-body-foreground'}>{show(r[c])}</Td>)}
                    <Td className="whitespace-nowrap text-muted-foreground">{show(r.LastModifiedDate, { type: 'datetime' } as SfField)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-xs text-muted-foreground">Read live from Salesforce as {cfg.connected_as ?? 'the connected user'}. Nothing is copied into LawFirm OS.</p>
      {open ? <RecordDialog sf={sf} organizationId={organizationId} object={open.object} id={open.id} summary={cfg.objects![open.object]!} onClose={() => setOpen(null)} /> : null}
    </div>
  )
}

function RecordDialog({ sf, organizationId, object, id, summary, onClose }: { sf: SalesforceData; organizationId: string; object: SfObject; id: string; summary: SfObjectSummary; onClose: () => void }) {
  const [record, setRecord] = useState<SfRecord | null>(null)
  const [writable, setWritable] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Record<string, unknown>>({})
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const instance = sf.connection?.config.instance_url

  useEffect(() => {
    let live = true
    void salesforceService.get(organizationId, object, id).then((res) => {
      if (!live) return
      if (res.error !== null) { setError(res.error); return }
      setRecord(res.data.record)
      setWritable(res.data.writable)
    })
    return () => { live = false }
  }, [organizationId, object, id])

  const fields = useMemo(() => (record ? summary.fields.filter((f) => f.name in record && f.name !== 'Id') : []), [record, summary])
  const editable = summary.fields.filter((f) => writable.includes(f.name) && f.updateable)
  const changed = record ? Object.fromEntries(Object.entries(draft).filter(([k, v]) => (v ?? '') !== (record[k] ?? ''))) : {}

  const propose = async () => {
    setBusy(true)
    const res = await salesforceService.proposeUpdate(organizationId, { object, id, changes: changed, reason })
    setBusy(false)
    if (res.error !== null) { toast.error(res.error); return }
    toast.success('Update sent for approval. Nothing is written to Salesforce until an approver agrees.')
    await sf.reload()
    onClose()
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto bg-popover">
        <DialogHeader>
          <DialogTitle>{record ? show(record.Name ?? record.Id) : summary.label}</DialogTitle>
          <DialogDescription>
            Salesforce {summary.label.toLowerCase()} <span className="font-mono">{id}</span>
            {instance ? <> · <a className="inline-flex items-center gap-1 text-gold-ink hover:underline" href={`${instance}/${id}`} target="_blank" rel="noreferrer">Open in Salesforce <ExternalLink className="h-3 w-3" strokeWidth={1.5} /></a></> : null}
          </DialogDescription>
        </DialogHeader>
        {error ? <p className="text-[13px] text-destructive">{error}</p> : !record ? <LoadingBlock rows={5} /> : !editing ? (
          <dl className="grid grid-cols-[minmax(0,180px)_1fr] gap-x-4 gap-y-2 text-[13px]">
            {fields.map((f) => (
              <div key={f.name} className="contents">
                <dt className="text-muted-foreground">{f.label}</dt>
                <dd className="break-words text-foreground">{show(record[f.name], f)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="space-y-4">
            {editable.map((f) => <FieldInput key={f.name} field={f} value={f.name in draft ? draft[f.name] : record[f.name]} onChange={(v) => setDraft({ ...draft, [f.name]: v })} />)}
            <div className="space-y-1.5">
              <Label htmlFor="sf-reason">Reason for the approver</Label>
              <Textarea id="sf-reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: client confirmed the new phone number on the intake call" />
            </div>
          </div>
        )}
        <DialogFooter>
          {editing ? (
            <>
              <Button variant="outline" onClick={() => { setEditing(false); setDraft({}) }} disabled={busy}>Back</Button>
              <Button onClick={propose} disabled={busy || !Object.keys(changed).length}>{busy ? <Loader2 className="animate-spin" /> : null} Send for approval</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={onClose}>Close</Button>
              {sf.access.request && editable.length && record ? <Button onClick={() => setEditing(true)}>Propose changes</Button> : null}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FieldInput({ field, value, onChange }: { field: SfField; value: unknown; onChange: (v: unknown) => void }) {
  const id = `sf-${field.name}`
  if (field.type === 'boolean') {
    return (
      <div className="space-y-1.5">
        <Label>{field.label}</Label>
        <Select value={value ? 'yes' : 'no'} onValueChange={(v) => onChange(v === 'yes')}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="yes">Yes</SelectItem><SelectItem value="no">No</SelectItem></SelectContent>
        </Select>
      </div>
    )
  }
  if (field.type === 'picklist' && field.picklist) {
    return (
      <div className="space-y-1.5">
        <Label>{field.label}</Label>
        <Select value={value ? String(value) : '__none'} onValueChange={(v) => onChange(v === '__none' ? null : v)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {field.nillable ? <SelectItem value="__none">(empty)</SelectItem> : null}
            {field.picklist.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
    )
  }
  const numeric = ['int', 'double', 'currency', 'percent'].includes(field.type)
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{field.label}</Label>
      {field.type === 'textarea' ? (
        <Textarea id={id} rows={3} maxLength={field.length || undefined} value={value === null || value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <Input
          id={id}
          type={field.type === 'date' ? 'date' : numeric ? 'number' : field.type === 'email' ? 'email' : 'text'}
          maxLength={field.length || undefined}
          value={value === null || value === undefined ? '' : String(value)}
          onChange={(e) => onChange(numeric ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)}
        />
      )}
    </div>
  )
}
