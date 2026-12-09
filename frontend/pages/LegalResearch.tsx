// Legal Research Workspace. Demo mode shows simulated structures; live mode
// runs the Claude research agent, whose authorities are always unverified.
import { useEffect, useState } from 'react'
import { BookOpenText, Save } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Skeleton } from '../lib/shadcn/skeleton'
import { toast } from '../lib/shadcn/sonner'
import { PageHeader, StatusBadge, DemoNotice, EmptyState } from '../components/ui-bits'
import { useListCases } from '../hooks/backend/cases'
import { useGenerateResearch } from '../hooks/backend/ai'
import { useListResearch } from '../hooks/backend/research'
import type { CaseListResult, CaseListRow, ResearchResultData, ResearchRow } from '../lib/api-types'
import { formatDateTime } from '../lib/domain'
import { LIVE_DATA, asId } from '../lib/live'

export default function LegalResearch() {
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })
  const research = useGenerateResearch()
  const history = useListResearch({ cachePolicy: 'stale-while-revalidate' })
  const [query, setQuery] = useState('')
  const [jurisdiction, setJurisdiction] = useState('California')
  const [caseType, setCaseType] = useState('Lemon Law')
  const [caseId, setCaseId] = useState('')
  const [result, setResult] = useState<ResearchResultData | null>(null)

  useEffect(() => {
    cases.trigger({ pageSize: 50 })
    history.trigger({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const caseRows = ((cases.data as CaseListResult | null)?.rows ?? []) as CaseListRow[]
  const historyRows = ((history.data as { rows?: ResearchRow[] } | null)?.rows ?? []) as ResearchRow[]

  const run = async () => {
    if (!query.trim()) { toast.error('Enter a research question'); return }
    const res = await research.trigger({ query, jurisdiction, caseType, caseId: caseId && caseId !== 'none' ? asId(caseId) : undefined })
    if (res.error) { toast.error(String(res.error)); return }
    setResult(res.result as ResearchResultData)
    history.trigger({})
  }

  return (
    <div>
      <PageHeader
        title="Legal Research"
        art
        subtitle="Organize research questions by jurisdiction and case type. The workspace never fabricates statutes or citations."
      />
      {LIVE_DATA ? (
        <DemoNotice title="No verified legal research provider is connected">
          Claude answers from general legal knowledge and, when you link a case, that matter's records. Nothing here has been checked against a legal research database: treat every statute, regulation or case it names as something to verify, not as a citation. A run usually takes one to two minutes.
        </DemoNotice>
      ) : (
        <DemoNotice title="No verified legal research provider is connected">
          Results below are simulated placeholder structures (research topic areas and questions to investigate), not real statutes, regulations or case law. Attorneys must verify every authority through an approved research service. Simulated citations are never shown because none exist.
        </DemoNotice>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-4"><CardTitle>Research query</CardTitle></CardHeader>
            <CardContent className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="researchQuery">Question</Label>
                <Input id="researchQuery" value={query} onChange={(e) => setQuery(e.target.value)} placeholder='e.g. "What legal requirements should the attorney investigate?"' />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="grid gap-2">
                  <Label>Jurisdiction</Label>
                  <Select value={jurisdiction} onValueChange={setJurisdiction}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{['California', 'Arizona', 'Nevada', 'Federal'].map((j) => <SelectItem key={j} value={j}>{j}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label>Case type</Label>
                  <Select value={caseType} onValueChange={setCaseType}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{['Lemon Law', 'Auto Defect', 'Warranty Dispute', 'Consumer Fraud', 'Breach of Contract'].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label>Save to case</Label>
                  <Select value={caseId} onValueChange={setCaseId}>
                    <SelectTrigger><SelectValue placeholder="Optional" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Not linked</SelectItem>
                      {caseRows.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.case_number}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button onClick={run} disabled={research.loading} className="w-fit">
                <BookOpenText className="h-4 w-4" /> {research.loading ? (LIVE_DATA ? 'Researching, about 1–2 min…' : 'Researching…') : 'Run research'}
              </Button>
            </CardContent>
          </Card>

          {research.loading ? (
            <Skeleton className="h-64 w-full bg-secondary" />
          ) : result ? (
            <Card className="border-warning/35">
              <CardHeader className="pb-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge label={result.label} tone="amber" />
                  <span className="text-sm font-medium">Query: {result.query}</span>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {result.summary ? <p className="text-sm leading-6 text-body-foreground">{result.summary}</p> : null}
                {result.findings && result.findings.length ? (
                  <div>
                    <div className="mb-2 text-[13px] font-medium text-muted-foreground">Findings</div>
                    <div className="grid gap-2">
                      {result.findings.map((f, i) => (
                        <div key={i} className="rounded-md border border-border p-3">
                          <div className="flex items-start gap-2">
                            <StatusBadge label={`${f.confidence} confidence`} tone={f.confidence === 'high' ? 'green' : f.confidence === 'medium' ? 'blue' : 'amber'} className="shrink-0" />
                            <span className="text-[13px] leading-5 text-foreground">{f.point}</span>
                          </div>
                          {f.sources.length ? <p className="mt-1 text-xs text-muted-foreground">Basis: {f.sources.join('; ')}</p> : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {result.simulated === false && result.topic_areas.length ? <div className="text-[13px] font-medium text-muted-foreground">Authorities to verify</div> : null}
                <div className="grid gap-2">
                  {result.topic_areas.map((a, i) => (
                    <div key={i} className="rounded-md border border-border p-3">
                      <div className="text-sm font-medium text-foreground">{a.area}</div>
                      <p className="mt-1 text-xs text-muted-foreground">{a.guidance}</p>
                    </div>
                  ))}
                </div>
                <div>
                  <div className="mb-1 text-[13px] font-medium text-muted-foreground">{result.simulated === false ? 'Open questions' : 'Suggested research questions'}</div>
                  <ul className="list-inside list-disc text-xs text-muted-foreground">
                    {result.suggested_research_questions.map((q, i) => <li key={i}>{q}</li>)}
                  </ul>
                </div>
                <p className="text-xs text-destructive">{result.disclaimer}</p>
              </CardContent>
            </Card>
          ) : (
             <EmptyState title="No active research" hint={LIVE_DATA ? 'Enter a research question. Link a case to ground the answer in its records.' : 'Enter a research question to see the simulated structure.'} icon={<BookOpenText className="h-8 w-8" />} />
          )}
        </div>

        <Card>
          <CardHeader className="pb-4"><CardTitle>Research history</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {historyRows.length === 0 ? <p className="text-xs text-muted-foreground">No research sessions yet.</p> : historyRows.map((h) => (
              <div key={h.id} className="rounded-md border border-border p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium">{h.input_summary}</span>
                  <StatusBadge label={h.simulated ? 'Simulated' : LIVE_DATA ? 'Unverified' : 'Recorded'} tone={h.simulated || LIVE_DATA ? 'amber' : 'green'} className="shrink-0" />
                </div>
                <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{h.case_number ?? 'Unlinked'}</span>
                  <span>{formatDateTime(h.created_at)}</span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
        <Save className="h-3 w-3" /> {LIVE_DATA ? 'Every research run is kept in the history with the question asked and who asked it.' : 'Linking research to a case records it in the case activity history and the research audit trail.'}
      </div>
    </div>
  )
}
