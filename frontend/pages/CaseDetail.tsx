// Case detail workspace with nine functional tabs.
import { useCallback, useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../lib/shadcn/tabs'
import { Skeleton } from '../lib/shadcn/skeleton'
import { StatusBadge, caseStatusTone, priorityTone, ErrorBlock, DemoNotice } from '../components/ui-bits'
import { CASE_STATUS_LABELS, PRIORITY_LABELS, titleize, formatDate } from '../lib/domain'
import type { CaseDetail } from '../lib/api-types'
import { useGetCaseDetail } from '../hooks/backend/cases'
import { LIVE_DATA } from '../lib/live'
import { CaseOverviewTab, ClientInfoTab, VehicleInfoTab } from './case/tabs-info'
import { DocumentsTab, EvidenceTimelineTab, TasksTab } from './case/tabs-records'
import { AiAnalysisTab, CommunicationsTab, ActivityTab } from './case/tabs-ai'

export default function CaseDetailPage() {
  const { caseId } = useParams()
  const detail = useGetCaseDetail({ cachePolicy: 'stale-while-revalidate' })
  const [tick, setTick] = useState(0)

  const load = useCallback(() => {
    if (caseId) detail.trigger({ caseId: LIVE_DATA ? caseId : Number(caseId) }, { skipCache: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId])

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, tick])

  if (detail.error) {
    return (
      <div>
        <BackLink />
        <ErrorBlock message={detail.error} />
      </div>
    )
  }
  if (!detail.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72 bg-secondary" />
        <Skeleton className="h-64 w-full bg-secondary" />
      </div>
    )
  }

  const d = detail.data as CaseDetail
  const c = d.case

  return (
    <div>
      <BackLink />
      <div className="mb-8">
        <div className="inline-flex h-7 items-center rounded-md border border-gold/40 bg-gold-soft/60 px-2.5 text-[13px] font-semibold tracking-[0.01em] text-primary">
          {c.case_number}
        </div>
        <h1 className="knight-title mt-3 text-[32px] leading-[1.15] text-foreground">{c.client_name}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-body-foreground">
          <StatusBadge label={CASE_STATUS_LABELS[c.status] ?? titleize(c.status)} tone={caseStatusTone(c.status)} />
          <StatusBadge label={`${PRIORITY_LABELS[c.priority] ?? c.priority} priority`} tone={priorityTone(c.priority)} />
          <span>{c.case_type}</span>
          <span>{c.jurisdiction}</span>
          <span className="text-muted-foreground">Intake <span className="text-xs">{formatDate(c.intake_date)}</span></span>
        </div>
      </div>
      {LIVE_DATA ? null : <DemoNotice>Fictional demonstration case record. Tab data is read live from the workspace database.</DemoNotice>}

      <Tabs defaultValue="overview">
        <TabsList className="flex w-full">
          {([
            ['overview', 'Overview'], ['client', 'Client'], ['vehicle', 'Vehicle'],
            ['documents', 'Documents'], ['timeline', 'Evidence timeline'], ['ai', 'AI analysis'],
            ['tasks', 'Tasks'], ['comms', 'Communications'], ['activity', 'Activity'],
          ] as Array<[string, string]>).map(([value, label]) => (
            <TabsTrigger key={value} value={value}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview"><CaseOverviewTab detail={d} /></TabsContent>
        <TabsContent value="client"><ClientInfoTab detail={d} /></TabsContent>
        <TabsContent value="vehicle"><VehicleInfoTab detail={d} /></TabsContent>
        <TabsContent value="documents"><DocumentsTab detail={d} onChanged={() => setTick((t) => t + 1)} /></TabsContent>
        <TabsContent value="timeline"><EvidenceTimelineTab detail={d} /></TabsContent>
        <TabsContent value="ai"><AiAnalysisTab detail={d} onChanged={() => setTick((t) => t + 1)} /></TabsContent>
        <TabsContent value="tasks"><TasksTab detail={d} onChanged={() => setTick((t) => t + 1)} /></TabsContent>
        <TabsContent value="comms"><CommunicationsTab detail={d} onChanged={() => setTick((t) => t + 1)} /></TabsContent>
        <TabsContent value="activity"><ActivityTab detail={d} /></TabsContent>
      </Tabs>
    </div>
  )
}

function BackLink() {
  return (
    <Link to="/cases" className="mb-6 inline-flex items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground">
      <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} /> Cases
    </Link>
  )
}
