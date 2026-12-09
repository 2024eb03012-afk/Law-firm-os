// AI Case Intelligence: case-scoped structured AI analysis workspace.
import { useEffect, useState } from 'react'
import { Check, CircleDashed, ScanSearch } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Skeleton } from '../lib/shadcn/skeleton'
import { toast } from '../lib/shadcn/sonner'
import { PageHeader, StatusBadge, DemoNotice, EmptyState, ErrorBlock, AiDisclaimer } from '../components/ui-bits'
import { useListCases } from '../hooks/backend/cases'
import { useRunCaseAnalysis } from '../hooks/backend/ai'
import type { CaseListResult, CaseListRow, AnalysisResult } from '../lib/api-types'
import { titleize } from '../lib/domain'
import { LIVE_DATA, asId } from '../lib/live'

export default function AiCaseIntelligence() {
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })
  const run = useRunCaseAnalysis()
  const [caseId, setCaseId] = useState<string>('')
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [raw, setRaw] = useState<string | null>(null)

  useEffect(() => {
    cases.trigger({ pageSize: 50 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const rows = ((cases.data as CaseListResult | null)?.rows ?? []) as CaseListRow[]

  const analyze = async () => {
    if (!caseId) { toast.error('Select a case first'); return }
    setResult(null); setRaw(null)
    const res = await run.trigger({ caseId: asId(caseId) })
    if (res.error) { toast.error(String(res.error)); return }
    if (res.analysis) setResult(res.analysis as AnalysisResult)
    else setRaw(String(res.raw ?? ''))
    toast.success(LIVE_DATA ? 'Analysis complete and saved to the matter' : 'Analysis complete — saved to ai_runs and routed to the Approval Center')
  }

  return (
    <div>
      <PageHeader
        title="AI Case Intelligence"
        art
        subtitle="Structured AI analysis of a single case, grounded strictly in that case's permitted records. Every finding is labeled as source-backed or assumed."
      />
      {LIVE_DATA ? (
        <DemoNotice title="Claude reads only this matter's records">
          The analysis agent reads the matter's summary, timeline, tasks and documents as you, so it sees only what you can see. It saves the result to the matter's AI Analysis tab and changes nothing else. A run usually takes one to two minutes. Output is an operational aid, not legal advice.
        </DemoNotice>
      ) : (
        <DemoNotice>
          Analysis is generated with the workspace's configured AI model over fictional demo records. Output is an operational aid, not legal advice, and is always routed to the Approval Center for attorney review.
        </DemoNotice>
      )}
      <ErrorBlock message={run.error ?? cases.error} />

      <Card className="mb-6">
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-64 flex-1">
            <Select value={caseId} onValueChange={setCaseId}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select a case…" /></SelectTrigger>
              <SelectContent>
                {rows.map((r) => (
                  <SelectItem key={r.id} value={String(r.id)}>
                    {r.case_number} — {r.client_name} ({r.case_type})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button onClick={analyze} disabled={run.loading || !caseId}>
            {run.loading ? (LIVE_DATA ? 'Analyzing, about 1–2 min…' : 'Analyzing…') : 'Run analysis'}
          </Button>
        </CardContent>
      </Card>

      {run.loading ? (
        <div className="space-y-4">
          <Skeleton className="h-28 w-full bg-secondary" />
          <Skeleton className="h-48 w-full bg-secondary" />
          <Skeleton className="h-36 w-full bg-secondary" />
        </div>
      ) : result ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="lg:col-span-2">
            <CardHeader className="pb-4"><CardTitle>A. Case overview</CardTitle></CardHeader>
            <CardContent><p className="text-sm text-body-foreground">{result.case_overview}</p></CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-4"><CardTitle>B. Key facts</CardTitle></CardHeader>
            <CardContent className="grid gap-2">
              {result.key_facts?.map((f, i) => (
                <div key={i} className="flex items-start gap-2 text-[13px] leading-5">
                  <StatusBadge label={f.source_backed ? 'Source-backed' : 'Assumption'} tone={f.source_backed ? 'green' : 'amber'} className="shrink-0" />
                  <span><span className="text-foreground">{f.fact}</span> <span className="text-muted-foreground">({f.source})</span></span>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-4"><CardTitle>C. Evidence analysis</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-[13px] font-medium text-success">Available</div>
                {(result.evidence?.available ?? []).map((e, i) => (
                  <div key={i} className="text-[13px] leading-5 text-body-foreground">• {e.item} <span className="text-muted-foreground">({e.source})</span></div>
                ))}
              </div>
              <div>
                <div className="mb-1 text-[13px] font-medium text-warning">Missing</div>
                {(result.evidence?.missing ?? []).map((e, i) => (
                  <div key={i} className="text-[13px] leading-5 text-body-foreground">• {e.item} — {e.why_it_matters}</div>
                ))}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-4"><CardTitle>D. Timeline</CardTitle></CardHeader>
            <CardContent className="space-y-1">
              {result.timeline?.map((t, i) => (
                <div key={i} className="flex gap-3 text-[13px] leading-5">
                  <span className="w-24 shrink-0 text-xs text-muted-foreground">{t.date}</span>
                  <span className="text-body-foreground">{t.event} <span className="text-muted-foreground">({t.source})</span></span>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-4"><CardTitle>E. Potential issues</CardTitle></CardHeader>
            <CardContent className="grid gap-2">
              {result.potential_issues?.map((p, i) => (
                <div key={i} className="rounded-lg border border-border p-3 text-[13px] leading-5">
                  <div className="flex items-center gap-2">
                    <StatusBadge label={titleize(p.type)} tone={p.type === 'inconsistency' ? 'red' : p.type === 'missing_information' ? 'amber' : 'slate'} />
                    <span className="font-medium text-foreground">{p.issue}</span>
                  </div>
                  <p className="mt-1 text-muted-foreground">{p.detail}</p>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader className="pb-4"><CardTitle>F. Recommended next steps</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <AiDisclaimer>AI-generated suggestions for operational next steps — clearly not legal conclusions. Consequential actions require attorney approval.</AiDisclaimer>
              <div className="grid gap-2 md:grid-cols-2">
                {result.recommended_next_steps?.map((s, i) => (
                  <div key={i} className="flex items-start gap-2 rounded-lg border border-border p-3 text-[13px] leading-5">
                    {s.requires_approval ? <CircleDashed className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" /> : <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />}
                    <span><span className="text-foreground">{s.step}</span> <span className="text-muted-foreground">— {s.rationale}</span></span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : raw ? (
        <Card><CardContent className="whitespace-pre-wrap text-sm">{raw}</CardContent></Card>
      ) : (
        <EmptyState
          title="Choose a case to analyze"
          hint="The agent reads the case's documents, timeline, tasks, and communications, then produces a structured review for attorney sign-off."
          icon={<ScanSearch />}
        />
      )}
    </div>
  )
}
