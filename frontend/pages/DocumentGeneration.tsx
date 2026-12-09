// Document Generation: AI first drafts that always require attorney approval.
import { useEffect, useState } from 'react'
import { FilePen, Save, ShieldCheck, Download } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { Textarea } from '../lib/shadcn/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { toast } from '../lib/shadcn/sonner'
import { PageHeader, StatusBadge, DemoNotice, EmptyState, approvalTone } from '../components/ui-bits'
import { useListCases } from '../hooks/backend/cases'
import { useGenerateDraft } from '../hooks/backend/ai'
import { useSaveDraft, useListDrafts } from '../hooks/backend/drafts'
import type { Id, CaseListResult, CaseListRow, DraftRow } from '../lib/api-types'
import { formatDateTime } from '../lib/domain'
import { LIVE_DATA, asId } from '../lib/live'

const DOC_TYPES = ['Case Summary', 'Client Update Email', 'Evidence Checklist', 'Demand Letter Draft', 'Internal Case Review', 'Follow-up Letter']
const TONES = ['professional', 'formal', 'plain-language', 'empathetic']
const TEMPLATES = ['Standard', 'Concise', 'Detailed narrative']

export default function DocumentGeneration() {
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })
  const generate = useGenerateDraft()
  const saveDraft = useSaveDraft()
  const drafts = useListDrafts({ cachePolicy: 'stale-while-revalidate' })

  const [caseId, setCaseId] = useState('')
  const [docType, setDocType] = useState('Case Summary')
  const [tone, setTone] = useState('professional')
  const [template, setTemplate] = useState('Standard')
  const [instructions, setInstructions] = useState('')
  const [draftId, setDraftId] = useState<Id | null>(null)
  const [content, setContent] = useState('')
  const [title, setTitle] = useState('')
  const [gaps, setGaps] = useState<string[]>([])

  const loadDrafts = () => drafts.trigger({})
  useEffect(() => {
    cases.trigger({ pageSize: 50 })
    loadDrafts()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const caseRows = ((cases.data as CaseListResult | null)?.rows ?? []) as CaseListRow[]
  const draftRows = ((drafts.data as { rows?: DraftRow[] } | null)?.rows ?? []) as DraftRow[]
  const selectedCase = caseRows.find((r) => String(r.id) === caseId)

  const generateDraft = async () => {
    if (!caseId) { toast.error('Select a case'); return }
    const res = await generate.trigger({ caseId: asId(caseId), docType, tone, template, instructions: instructions || undefined })
    if (res.error) { toast.error(String(res.error)); return }
    setDraftId(asId(res.draftId as string))
    setContent(String(res.content))
    setTitle(res.title ? String(res.title) : `${docType} — ${String(res.caseNumber)}`)
    setGaps(Array.isArray(res.gaps) ? (res.gaps as string[]) : [])
    toast.success('First draft generated — editable below')
    loadDrafts()
  }

  const save = async (submit: boolean) => {
    if (!content.trim()) { toast.error('Nothing to save'); return }
    const res = await saveDraft.trigger({ draftId: draftId ?? undefined, caseId: caseId ? asId(caseId) : undefined, docType, title, content, submitForApproval: submit })
    if (res.error) { toast.error(String(res.error)); return }
    if (res.draftId) setDraftId(asId(res.draftId as string))
    toast.success(submit ? 'Submitted to the Approval Center for attorney review' : 'Draft saved')
    loadDrafts()
  }

  const download = () => {
    const blob = new Blob([content], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${title.replace(/[^a-z0-9]+/gi, '_').toLowerCase() || 'draft'}.txt`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Draft downloaded as .txt')
  }

  return (
    <div>
      <PageHeader
        title="Document Generation"
        subtitle="Generate first drafts of legal documents from permitted case data. Drafts are editable, savable, and always routed through attorney approval."
      />
      {LIVE_DATA ? (
        <DemoNotice title="Drafts stay drafts until an attorney approves them">
          Claude drafts from the selected matter's records only and leaves a placeholder wherever a fact or signature is missing. The draft is saved to the matter as an editable draft; submitting it sends it to the Approval Center. Nothing is sent or filed. A draft usually takes one to two minutes.
        </DemoNotice>
      ) : (
        <DemoNotice>
          Every generated document is marked "AI-GENERATED DRAFT — REQUIRES ATTORNEY REVIEW". Nothing is ever sent or filed automatically. Generation uses the workspace's configured AI model over fictional demo data.
        </DemoNotice>
      )}

      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-4"><CardTitle>Draft setup</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              <div className="grid gap-2">
                <Label>Case *</Label>
                <Select value={caseId} onValueChange={setCaseId}>
                  <SelectTrigger><SelectValue placeholder="Select a case" /></SelectTrigger>
                  <SelectContent>
                    {caseRows.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.case_number} — {r.client_name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label>Document type *</Label>
                <Select value={docType} onValueChange={setDocType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{DOC_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label>Tone</Label>
                  <Select value={tone} onValueChange={setTone}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{TONES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label>Template</Label>
                  <Select value={template} onValueChange={setTemplate}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{TEMPLATES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="genInstructions">Additional instructions</Label>
                <Textarea id="genInstructions" value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={3} placeholder="e.g. keep under one page; reference the inspection report" />
              </div>
              <Button onClick={generateDraft} disabled={generate.loading}>
                <FilePen className="h-4 w-4" /> {generate.loading ? (LIVE_DATA ? 'Drafting, about 1–2 min…' : 'Generating…') : 'Generate first draft'}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-4"><CardTitle>Recent drafts</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {draftRows.length === 0 ? <p className="text-xs text-muted-foreground">No drafts yet.</p> : draftRows.slice(0, 8).map((d) => (
                <button key={d.id} onClick={() => { setDraftId(d.id); setCaseId(String(d.case_id)); setDocType(d.doc_type); setTitle(d.title); setGaps([]); if (d.content !== undefined) setContent(d.content) }} className="w-full rounded-md border border-border p-2 text-left hover:border-primary/40">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium">{d.title}</span>
                    <StatusBadge label={d.status.replace('_', ' ')} tone={approvalTone(d.status)} className="shrink-0" />
                  </div>
                  <div className="mt-0.5 flex justify-between text-xs text-muted-foreground">
                    <span>{d.case_number}</span>
                    <span>{formatDateTime(d.updated_at)}</span>
                  </div>
                </button>
              ))}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>Draft editor</CardTitle>
              {selectedCase ? <StatusBadge label={selectedCase.case_number} tone="blue" /> : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {content ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => save(false)} disabled={saveDraft.loading}><Save className="h-3.5 w-3.5" /> Save as draft</Button>
                  <Button size="sm" onClick={() => save(true)} disabled={saveDraft.loading}><ShieldCheck className="h-3.5 w-3.5" /> Submit for attorney approval</Button>
                  <Button variant="outline" size="sm" onClick={download}><Download className="h-3.5 w-3.5" /> Export .txt</Button>
                </div>
                {gaps.length ? (
                  <div className="rounded-md border border-warning/30 bg-warning/[0.06] px-3 py-2 text-xs leading-5 text-foreground">
                    <div className="font-medium">Missing from the records</div>
                    <ul className="mt-1 list-inside list-disc text-muted-foreground">{gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
                  </div>
                ) : null}
                <Input value={title} onChange={(e) => setTitle(e.target.value)}  placeholder="Draft title" />
                <Textarea value={content} onChange={(e) => setContent(e.target.value)} rows={22} className="font-display text-[15px] leading-relaxed" />
              </>
            ) : (
              <EmptyState title="No draft loaded" hint="Select a case and document type, then generate a first draft. Saved drafts can be reloaded from the left." icon={<FilePen />} />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
