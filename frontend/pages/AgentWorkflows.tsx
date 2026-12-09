// Agent Workflows: the organization's AI agents with run controls and execution
// history. Demo mode runs simulated pipelines; live mode starts real agent runs
// (agent_executions) that the agent-worker carries out as the signed-in user.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Play, CheckCircle2, XCircle, RefreshCw, Check } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../lib/shadcn/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { Label } from '../lib/shadcn/label'
import { Input } from '../lib/shadcn/input'
import { Textarea } from '../lib/shadcn/textarea'
import { toast } from '../lib/shadcn/sonner'
import { PageHeader, StatusBadge, DemoNotice, LoadingBlock, ErrorBlock, ReviewMark } from '../components/ui-bits'
import { useListWorkflows, useRunWorkflow, useUpdateWorkflowExecution } from '../hooks/backend/workflows'
import { useListCases } from '../hooks/backend/cases'
import type { Id, CaseListResult, CaseListRow, WorkflowRow, WorkflowExecutionRow } from '../lib/api-types'
import { formatDateTime, titleize } from '../lib/domain'
import { LIVE_DATA, asId } from '../lib/live'
import { documentChoices, type LiveExecutionRow, type LiveWorkflowRow } from '../services/ai-pages.service'

type FieldSchema = { type?: string; enum?: string[]; minLength?: number; maxLength?: number }
type InputSchema = { properties?: Record<string, FieldSchema>; required?: string[] }

/** Builds a run's input from the agent's JSON schema; returns an error message when a required field is missing. */
function collectInput(schema: InputSchema, values: Record<string, string | boolean>): { input: Record<string, unknown> } | { error: string } {
  const input: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(schema.properties ?? {})) {
    const v = values[key]
    if (field.type === 'boolean') { if (typeof v === 'boolean') input[key] = v; continue }
    const text = typeof v === 'string' ? v.trim() : ''
    if (!text) {
      if (schema.required?.includes(key)) return { error: `${titleize(key)} is required` }
      continue
    }
    if (field.minLength && text.length < field.minLength) return { error: `${titleize(key)} needs at least ${field.minLength} characters` }
    input[key] = text
  }
  return { input }
}

const STATUS_TONES: Record<string, 'green' | 'red' | 'amber' | 'blue' | 'neutral'> = {
  completed: 'green', failed: 'red', awaiting_approval: 'amber', running: 'blue',
}

export default function AgentWorkflows() {
  const list = useListWorkflows({ cachePolicy: 'stale-while-revalidate' })
  const runWf = useRunWorkflow()
  const updateExec = useUpdateWorkflowExecution()
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })

  const [runFor, setRunFor] = useState<WorkflowRow | null>(null)
  const [runCaseId, setRunCaseId] = useState('none')
  const [busy, setBusy] = useState(false)
  const [values, setValues] = useState<Record<string, string | boolean>>({})
  const [docs, setDocs] = useState<Array<{ id: string; title: string }>>([])
  const [openResult, setOpenResult] = useState<string | null>(null)

  const load = () => list.trigger({})
  useEffect(() => {
    load()
    cases.trigger({ pageSize: 50 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const workflows = ((list.data as { workflows?: WorkflowRow[] } | null)?.workflows ?? []) as WorkflowRow[]
  const executions = ((list.data as { executions?: WorkflowExecutionRow[] } | null)?.executions ?? []) as WorkflowExecutionRow[]
  const caseRows = ((cases.data as CaseListResult | null)?.rows ?? []) as CaseListRow[]
  const liveAgent = LIVE_DATA ? (runFor as LiveWorkflowRow | null) : null
  const schema = (liveAgent?.input_schema ?? {}) as InputSchema
  const needsDocument = Boolean(schema.properties?.document_id)

  // Live runs finish in the background: refresh while any is in progress.
  const active = executions.some((e) => e.status === 'running')
  useEffect(() => {
    if (!LIVE_DATA || !active) return
    const t = setInterval(() => list.trigger({}, { skipCache: true }), 5000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  useEffect(() => {
    if (!needsDocument) return
    documentChoices(runCaseId !== 'none' ? runCaseId : null).then(setDocs).catch(() => setDocs([]))
  }, [needsDocument, runCaseId])

  const startLiveRun = async () => {
    if (!liveAgent) return
    if (liveAgent.requires_case && runCaseId === 'none') { toast.error('Select the case this agent works on'); return }
    const built = collectInput(schema, values)
    if ('error' in built) { toast.error(built.error); return }
    setBusy(true)
    const res = await runWf.trigger({ workflowId: liveAgent.id, caseId: runCaseId !== 'none' ? runCaseId : undefined, input: built.input })
    setBusy(false)
    if (res.error) { toast.error(String(res.error)); return }
    toast.success('Run started. Progress appears in the execution history.')
    setRunFor(null)
    list.trigger({}, { skipCache: true })
  }

  const startRun = async () => {
    if (!runFor) return
    if (LIVE_DATA) { await startLiveRun(); return }
    setBusy(true)
    const res = await runWf.trigger({ workflowId: runFor.id, caseId: runCaseId !== 'none' ? asId(runCaseId) : undefined })
    setBusy(false)
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(res.approvalGate ? `Run paused at approval gate: "${String(res.approvalGate)}"` : 'Workflow run completed')
    setRunFor(null)
    load()
  }

  const act = async (executionId: Id, action: string) => {
    const res = await updateExec.trigger({ executionId, action })
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(`Execution marked ${String(res.status).replace('_', ' ')}`)
    list.trigger({}, { skipCache: true })
  }

  return (
    <div>
      <PageHeader
        title="Agent Workflows"
        subtitle={LIVE_DATA ? "Your organization's AI agents. Each run works as the person who started it, and drafts always stop for attorney approval." : 'Five predefined AI agents for the case lifecycle. Approval-gate steps always stop the run and wait for an attorney.'}
      />
      {LIVE_DATA ? (
        <DemoNotice title="Agents read; people decide">
          Agents read the matter's records with the access of the person who starts them and never send, file or delete anything. Drafting agents save their work as a draft and open an approval; the run finishes when an attorney decides in the Approval Center.
        </DemoNotice>
      ) : (
        <DemoNotice>
          Workflow runs are simulated pipelines: steps execute in sequence and are recorded in the database, but no external systems are contacted. Approval-gate steps create real approval records.
        </DemoNotice>
      )}
      <ErrorBlock message={list.error ?? runWf.error ?? updateExec.error} />

      <div className="grid gap-4 xl:grid-cols-2">
        {workflows.length === 0 && list.loading ? <LoadingBlock rows={6} /> : workflows.map((w) => (
          <Card key={w.id}>
            <CardHeader className="pb-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle>{w.name}</CardTitle>
                  <div className="mt-1 text-[13px] text-muted-foreground">{w.trigger}</div>
                </div>
                <div className="flex items-center gap-4">
                  <StatusBadge label={w.status === 'active' ? 'Active' : 'Paused'} tone={w.status === 'active' ? 'green' : 'amber'} />
                  <Button size="sm" variant="outline" disabled={LIVE_DATA && w.status !== 'active'} onClick={() => { setRunFor(w); setRunCaseId('none'); setValues({}) }}><Play className="h-3.5 w-3.5" /> Run</Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-[13px] leading-5 text-body-foreground">{w.description}</p>
              <ol className="relative space-y-0 pt-1">
                {(w.steps ?? []).map((s, i, all) => (
                  <li key={i} className="relative flex items-start gap-3 pb-2.5 last:pb-0">
                    {i < all.length - 1 ? <span aria-hidden className="absolute left-[9px] top-5 h-[calc(100%-12px)] w-px bg-border" /> : null}
                    <span className="relative z-[1] flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border border-border bg-card text-xs leading-none text-muted-foreground">
                      {i + 1}
                    </span>
                    <span className="pt-px text-[13px] leading-5 text-foreground">{s.name.replace(/\s*\(approval gate\)\s*$/i, '')}</span>
                    {s.type === 'approval' || /approval gate/i.test(s.name) ? (
                      <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 pt-px text-xs text-primary"><ReviewMark reviewed={false} /> Attorney gate</span>
                    ) : null}
                  </li>
                ))}
              </ol>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                <span>Last run <span className="">{w.last_run_at ? formatDateTime(w.last_run_at) : 'never'}</span></span>
                <span><span className="tabular-nums text-body-foreground">{Number(w.success_rate).toFixed(1)}%</span> completed</span>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="mt-6">
        <CardHeader className="pb-4"><CardTitle>Execution history</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {executions.length === 0 ? <p className="text-[13px] text-muted-foreground">No executions recorded</p> : executions.map((e) => (
            <div key={e.id} className="rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge label={e.status.replace(/_/g, ' ')} tone={STATUS_TONES[e.status] ?? 'neutral'} />
                <span className="text-sm font-medium">{e.workflow_name}</span>
                <span className="text-xs text-muted-foreground">{LIVE_DATA ? null : <span className="">#{e.id} · </span>}by {e.triggered_by ?? 'system'}</span>
                <span className="ml-auto text-xs text-muted-foreground">{formatDateTime(e.started_at)}</span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                {(e.steps_detail ?? []).map((s, i) => (
                  <span key={i} className="flex items-center gap-1.5 text-[13px]">
                    {s.state === 'completed' ? <Check className="h-3.5 w-3.5 text-success" strokeWidth={1.5} /> : s.state === 'failed' ? <XCircle className="h-3.5 w-3.5 text-destructive" strokeWidth={1.5} /> : s.state === 'awaiting_approval' ? <ReviewMark reviewed={false} /> : <span className="h-1.5 w-1.5 rounded-full bg-foreground/20" aria-hidden />}
                    <span className={s.state === 'completed' ? 'text-muted-foreground' : s.state === 'pending' ? 'text-muted-foreground/50' : 'text-foreground'}>{s.name}</span>
                  </span>
                ))}
              </div>
              {e.current_step ? <div className="mt-2 text-[13px] text-muted-foreground">{e.current_step}</div> : null}
              {e.error ? <div className="mt-3 rounded-md border border-destructive/20 bg-destructive/[0.05] px-3 py-2 text-[13px] text-destructive">Error: {e.error}</div> : null}
              {LIVE_DATA ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {(e as LiveExecutionRow).result ? (
                    <Button size="sm" variant="outline" onClick={() => setOpenResult(openResult === String(e.id) ? null : String(e.id))}>
                      {openResult === String(e.id) ? 'Hide result' : 'View result'}
                    </Button>
                  ) : null}
                  {e.status === 'awaiting_approval' ? (
                    <Button size="sm" asChild><Link to="/approvals"><CheckCircle2 className="h-3.5 w-3.5" /> Open Approval Center</Link></Button>
                  ) : null}
                  {e.status === 'running' || e.status === 'awaiting_approval' ? (
                    <Button size="sm" variant="outline" onClick={() => act(e.id, 'cancel')}>Cancel run</Button>
                  ) : null}
                </div>
              ) : null}
              {LIVE_DATA && openResult === String(e.id) ? (
                <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-secondary/60 p-3 text-xs leading-5 text-body-foreground">
                  {JSON.stringify((e as LiveExecutionRow).result, null, 2)}
                </pre>
              ) : null}
              {!LIVE_DATA && e.status === 'awaiting_approval' ? (
                <div className="mt-3 flex gap-2">
                  <Button size="sm" onClick={() => act(e.id, 'resume')}><CheckCircle2 className="h-3.5 w-3.5" /> Approve and resume</Button>
                  <Button size="sm" variant="outline" onClick={() => act(e.id, 'fail')}>Stop run</Button>
                </div>
              ) : null}
            </div>
          ))}
        </CardContent>
      </Card>

      <Dialog open={Boolean(runFor)} onOpenChange={(open) => { if (!open) setRunFor(null) }}>
        <DialogContent className="bg-popover max-w-md">
          <DialogHeader>
            <DialogTitle>Run {runFor?.name}?</DialogTitle>
            <DialogDescription>{LIVE_DATA ? 'The agent works as you, on the case you choose. Runs take one to three minutes.' : 'The agent executes its steps as a simulated pipeline. Any approval gate pauses the run for attorney authorization.'}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label>{liveAgent?.requires_case ? 'Case *' : 'Related case (optional)'}</Label>
            <Select value={runCaseId} onValueChange={setRunCaseId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not linked to a case</SelectItem>
                {caseRows.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.case_number} — {r.client_name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {liveAgent ? (
            <div className="grid gap-4 pb-2">
              {Object.entries(schema.properties ?? {}).map(([key, field]) => {
                const label = `${titleize(key)}${schema.required?.includes(key) ? ' *' : ''}`
                const id = `agent-input-${key}`
                if (key === 'document_id') {
                  return (
                    <div key={key} className="grid gap-2">
                      <Label>Document *</Label>
                      <Select value={typeof values[key] === 'string' ? (values[key] as string) : ''} onValueChange={(v) => setValues({ ...values, [key]: v })}>
                        <SelectTrigger><SelectValue placeholder={docs.length ? 'Select a processed document' : 'No processed documents'} /></SelectTrigger>
                        <SelectContent>{docs.map((d) => <SelectItem key={d.id} value={d.id}>{d.title}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                  )
                }
                if (field.type === 'boolean') {
                  return (
                    <label key={key} htmlFor={id} className="flex items-center gap-2 text-sm text-foreground">
                      <input id={id} type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={values[key] === true} onChange={(e) => setValues({ ...values, [key]: e.target.checked })} />
                      {titleize(key)}
                    </label>
                  )
                }
                if (field.enum) {
                  return (
                    <div key={key} className="grid gap-2">
                      <Label>{label}</Label>
                      <Select value={typeof values[key] === 'string' && values[key] ? (values[key] as string) : 'default'} onValueChange={(v) => setValues({ ...values, [key]: v === 'default' ? '' : v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="default">Default</SelectItem>
                          {field.enum.map((o) => <SelectItem key={o} value={o}>{titleize(o)}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  )
                }
                const long = (field.maxLength ?? 0) > 300
                return (
                  <div key={key} className="grid gap-2">
                    <Label htmlFor={id}>{label}</Label>
                    {long ? (
                      <Textarea id={id} rows={4} maxLength={field.maxLength} value={(values[key] as string) ?? ''} onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
                    ) : (
                      <Input id={id} maxLength={field.maxLength} value={(values[key] as string) ?? ''} onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
                    )}
                  </div>
                )
              })}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRunFor(null)}>Cancel</Button>
            <Button onClick={startRun} disabled={busy}><RefreshCw className="h-4 w-4" /> {busy ? (LIVE_DATA ? 'Starting…' : 'Running…') : 'Start run'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
