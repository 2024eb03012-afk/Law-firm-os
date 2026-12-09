// Website Inquiry CRM: capture, qualify, track, and convert incoming website
// consultation leads into matters using Supabase persistence.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  User, Phone, Mail, MessageSquareText, Plus, Search, Trash2, CheckCircle2,
  FolderPlus, ArrowUpRight, Copy, Globe, UserPlus, Clock, Save, UserCheck,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Input } from '../lib/shadcn/input'
import { Label } from '../lib/shadcn/label'
import { Textarea } from '../lib/shadcn/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../lib/shadcn/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../lib/shadcn/tabs'
import { toast } from '../lib/shadcn/sonner'
import {
  EmptyState, ErrorBlock, FilterPills, LoadingBlock, PageHeader, StatStrip, StatusBadge,
} from '../components/ui-bits'
import { GmailComposeDialog } from '../components/GmailCaseEmails'
import { useAuth } from '../auth/AuthProvider'
import { gmailService } from '../services/gmail.service'
import { LIVE_DATA } from '../lib/live'
import {
  useCreateWebsiteInquiry,
  useDeleteWebsiteInquiry,
  useListWebsiteInquiries,
  useUpdateWebsiteInquiry,
} from '../hooks/backend/inquiries'
import { useCreateCase } from '../hooks/backend/cases'
import {
  CONSULTATION_OPTIONS,
  consultationLabel,
  INQUIRY_STATUSES,
  validateInquiryInput,
  type ConsultationType,
  type InquiryStatus,
  type WebsiteInquiryRow,
} from '../services/website-inquiries.service'
import { formatDateTime } from '../lib/domain'
import { leadAvatarUrl } from '../lib/lead-avatar'

const STATUS_TONE: Record<InquiryStatus, 'blue' | 'amber' | 'green' | 'slate' | 'neutral'> = {
  new: 'blue',
  contacted: 'amber',
  qualified: 'green',
  converted: 'slate',
  archived: 'neutral',
}

const STATUS_LABEL: Record<InquiryStatus, string> = {
  new: 'New lead',
  contacted: 'Contacted',
  qualified: 'Qualified',
  converted: 'Converted',
  archived: 'Archived',
}

type FilterValue = 'all' | InquiryStatus

// Prospect photo matched to the lead's first name (see lib/lead-avatar.ts);
// the initials show if the image fails to load.
function LeadAvatar({
  lead,
  className,
  fallbackClassName,
}: {
  lead: { id: string; first_name: string; last_name: string }
  className: string
  fallbackClassName: string
}) {
  const [failed, setFailed] = useState(false)
  const initials = `${lead.first_name[0] ?? ''}${lead.last_name[0] ?? ''}`.toUpperCase()
  if (failed) {
    return (
      <span className={`inline-flex shrink-0 items-center justify-center text-xs font-bold ${className} ${fallbackClassName}`}>
        {initials || <User className="h-4 w-4" />}
      </span>
    )
  }
  return (
    <img
      src={leadAvatarUrl(lead)}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className={`shrink-0 object-cover ${className}`}
    />
  )
}

function InquiryFormFields({
  firstName,
  lastName,
  phone,
  email,
  consultationType,
  message,
  onFirstName,
  onLastName,
  onPhone,
  onEmail,
  onConsultationType,
  onMessage,
  idPrefix = 'wi',
}: {
  firstName: string
  lastName: string
  phone: string
  email: string
  consultationType: ConsultationType
  message: string
  onFirstName: (v: string) => void
  onLastName: (v: string) => void
  onPhone: (v: string) => void
  onEmail: (v: string) => void
  onConsultationType: (v: ConsultationType) => void
  onMessage: (v: string) => void
  idPrefix?: string
}) {
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-first`}>First name *</Label>
          <div className="relative">
            <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id={`${idPrefix}-first`}
              value={firstName}
              onChange={(e) => onFirstName(e.target.value)}
              placeholder="Jordan"
              className="pl-9"
            />
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-last`}>Last name *</Label>
          <div className="relative">
            <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id={`${idPrefix}-last`}
              value={lastName}
              onChange={(e) => onLastName(e.target.value)}
              placeholder="Rivera"
              className="pl-9"
            />
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-phone`}>Phone</Label>
          <div className="relative">
            <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id={`${idPrefix}-phone`}
              type="tel"
              value={phone}
              onChange={(e) => onPhone(e.target.value)}
              placeholder="(555) 234-5678"
              className="pl-9"
            />
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-email`}>Email</Label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id={`${idPrefix}-email`}
              type="email"
              value={email}
              onChange={(e) => onEmail(e.target.value)}
              placeholder="jordan@example.com"
              className="pl-9"
            />
          </div>
        </div>
      </div>

      <div className="grid gap-2">
        <Label>What consultation are you requesting *</Label>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {CONSULTATION_OPTIONS.map((opt) => {
            const active = consultationType === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onConsultationType(opt.value)}
                className={`rounded-xl border p-3.5 text-left transition-colors ${
                  active
                    ? 'border-[#111111] bg-[#111111] text-white shadow-sheet'
                    : 'border-border bg-card text-foreground hover:border-foreground/30 hover:bg-secondary/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{opt.label}</span>
                  <span
                    className={`h-4 w-4 rounded-full border ${
                      active ? 'border-white bg-white' : 'border-muted-foreground/50'
                    }`}
                  />
                </div>
                <p className={`mt-1 text-xs leading-4 ${active ? 'text-white/80' : 'text-muted-foreground'}`}>
                  {opt.description}
                </p>
              </button>
            )
          })}
        </div>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${idPrefix}-message`}>Write your message below.*</Label>
        <Textarea
          id={`${idPrefix}-message`}
          rows={4}
          value={message}
          onChange={(e) => onMessage(e.target.value)}
          placeholder="Tell us about your vehicle, repair history, or legal question…"
        />
      </div>
    </div>
  )
}

export default function WebsiteInquiry() {
  const auth = useAuth()
  const list = useListWebsiteInquiries({ cachePolicy: 'stale-while-revalidate' })
  const createInquiry = useCreateWebsiteInquiry()
  const updateInquiry = useUpdateWebsiteInquiry()
  const deleteInquiry = useDeleteWebsiteInquiry()
  const createCase = useCreateCase()

  const [tab, setTab] = useState<'crm' | 'form'>('crm')
  const [filter, setFilter] = useState<FilterValue>('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [gmailConnected, setGmailConnected] = useState(false)
  const [gmailCompose, setGmailCompose] = useState<{ caseId: string; to: string } | null>(null)
  const [emailPromptLead, setEmailPromptLead] = useState<WebsiteInquiryRow | null>(null)

  // Inquiry form state (shared cleanly by tab form & modal)
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [consultationType, setConsultationType] = useState<ConsultationType>('lemon_law_review')
  const [message, setMessage] = useState('')

  // Notes editor for selected inquiry
  const [notesDraft, setNotesDraft] = useState('')
  const [savingNotes, setSavingNotes] = useState(false)
  const [updatingStatus, setUpdatingStatus] = useState(false)
  const [converting, setConverting] = useState(false)

  const load = () => list.trigger({})
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!LIVE_DATA || !auth.activeOrganization?.id || !auth.user?.id) return
    void gmailService.connection(auth.activeOrganization.id, auth.user.id).then((res) => {
      setGmailConnected(res.data?.status === 'connected')
    })
  }, [auth.activeOrganization?.id, auth.user?.id])

  const rows = useMemo(
    () => ((list.data as { rows?: WebsiteInquiryRow[] } | null)?.rows ?? []) as WebsiteInquiryRow[],
    [list.data],
  )

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (filter !== 'all' && r.status !== filter) return false
      if (!q) return true
      const full = `${r.first_name} ${r.last_name} ${r.phone ?? ''} ${r.email ?? ''} ${r.message}`.toLowerCase()
      return full.includes(q)
    })
  }, [rows, filter, search])

  const selected = useMemo(
    () => visible.find((r) => r.id === selectedId) ?? rows.find((r) => r.id === selectedId) ?? visible[0] ?? null,
    [visible, rows, selectedId],
  )

  useEffect(() => {
    setNotesDraft(selected?.notes ?? '')
  }, [selected?.id, selected?.notes])

  const count = (st: InquiryStatus) => rows.filter((r) => r.status === st).length
  const filterOptions: Array<{ value: FilterValue; label: string; count: number }> = [
    { value: 'all', label: 'All leads', count: rows.length },
    ...INQUIRY_STATUSES.map((s) => ({ value: s.value, label: s.label, count: count(s.value) })),
  ]

  const resetForm = () => {
    setFirstName('')
    setLastName('')
    setPhone('')
    setEmail('')
    setConsultationType('lemon_law_review')
    setMessage('')
  }

  const handleSubmitInquiry = async (closeAfter: boolean) => {
    const payload = { firstName, lastName, phone, email, consultationType, message }
    const err = validateInquiryInput(payload)
    if (err) { toast.error(err); return }
    const res = await createInquiry.trigger(payload)
    if (res.error) { toast.error(String(res.error)); return }
    const created = (res as { row?: WebsiteInquiryRow }).row
    toast.success('Website inquiry saved to CRM')
    resetForm()
    if (closeAfter) setModalOpen(false)
    else setTab('crm')
    if (created?.id) setSelectedId(created.id)
    await load()
  }

  const handleStatusChange = async (id: string, status: InquiryStatus) => {
    setUpdatingStatus(true)
    const res = await updateInquiry.trigger({ id, status })
    setUpdatingStatus(false)
    if (res.error) { toast.error(String(res.error)); return }
    toast.success(`Lead moved to ${STATUS_LABEL[status]}`)
    await load()
  }

  const handleSaveNotes = async () => {
    if (!selected) return
    setSavingNotes(true)
    const res = await updateInquiry.trigger({ id: selected.id, notes: notesDraft })
    setSavingNotes(false)
    if (res.error) { toast.error(String(res.error)); return }
    toast.success('CRM notes saved')
    await load()
  }

  const handleConvertToCase = async (lead: WebsiteInquiryRow): Promise<string | null> => {
    setConverting(true)
    const caseRes = await createCase.trigger({
      clientName: `${lead.first_name} ${lead.last_name}`.trim(),
      clientEmail: lead.email || undefined,
      clientPhone: lead.phone || undefined,
      caseType: lead.consultation_type === 'lemon_law_review' ? 'Lemon Law' : 'Consumer Protection',
      priority: lead.consultation_type === 'lemon_law_review' ? 'high' : 'medium',
      description: lead.message,
    })
    if (caseRes.error) {
      setConverting(false)
      toast.error(String(caseRes.error))
      return null
    }
    const newCaseId = String((caseRes as { caseId?: string | number }).caseId ?? '')
    const updRes = await updateInquiry.trigger({
      id: lead.id,
      status: 'converted',
      convertedCaseId: newCaseId || null,
    })
    setConverting(false)
    if (updRes.error) { toast.error(String(updRes.error)); return null }
    toast.success('Lead converted to case')
    await load()
    return newCaseId || null
  }

  const handleSendEmailClick = (lead: WebsiteInquiryRow) => {
    if (!lead.email) {
      toast.error('No email address on this inquiry')
      return
    }
    if (LIVE_DATA && lead.converted_case_id) {
      setGmailCompose({ caseId: lead.converted_case_id, to: lead.email })
      return
    }
    if (LIVE_DATA) {
      setEmailPromptLead(lead)
      return
    }
    window.location.href = `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent(`Regarding your ${consultationLabel(lead.consultation_type)} inquiry`)}`
  }

  const handleDelete = async (lead: WebsiteInquiryRow) => {
    const res = await deleteInquiry.trigger({ id: lead.id })
    if (res.error) { toast.error(String(res.error)); return }
    toast.success('Inquiry deleted')
    if (selectedId === lead.id) setSelectedId(null)
    await load()
  }

  const copyValue = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label} copied`)
    } catch {
      toast.error('Could not copy to clipboard')
    }
  }

  return (
    <div>
      <PageHeader
        title="Website Inquiry"
        subtitle="Capture incoming consultation requests, manage lead follow-up in an interactive CRM, and convert qualified inquiries into cases."
        actions={
          <Button onClick={() => setModalOpen(true)}>
            <Plus className="h-4 w-4" /> New inquiry
          </Button>
        }
      />

      <ErrorBlock message={list.error ?? createInquiry.error ?? updateInquiry.error} />

      <StatStrip
        className="mb-6 sm:grid-cols-2 xl:grid-cols-4"
        items={[
          { label: 'Total inquiries', value: rows.length, hint: 'Captured in Supabase', icon: <Globe /> },
          { label: 'New leads', value: count('new'), hint: 'Awaiting first contact', icon: <UserPlus />, emphasis: count('new') > 0 },
          { label: 'Qualified', value: count('contacted') + count('qualified'), hint: 'Active CRM follow-ups', icon: <UserCheck /> },
          { label: 'Converted to cases', value: count('converted'), hint: 'Moved into Case Management', icon: <CheckCircle2 /> },
        ]}
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'crm' | 'form')} className="space-y-5">
        <TabsList>
          <TabsTrigger value="crm">CRM Pipeline ({rows.length})</TabsTrigger>
          <TabsTrigger value="form">Website Inquiry Form</TabsTrigger>
        </TabsList>

        <TabsContent value="crm" className="mt-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <FilterPills label="Filter by stage" value={filter} onChange={setFilter} options={filterOptions} />
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, phone, email…"
                className="pl-9"
              />
            </div>
          </div>

          {!list.data && list.loading ? (
            <Card><LoadingBlock rows={5} /></Card>
          ) : visible.length === 0 ? (
            <Card className="pb-6 text-center">
              <EmptyState
                title={rows.length === 0 ? 'No website inquiries yet' : 'No inquiries match your filter'}
                hint="Submit a lead using the Website Inquiry Form tab or click New inquiry above."
                icon={<Globe />}
              />
              <Button variant="outline" onClick={() => setTab('form')}>
                Open inquiry form
              </Button>
            </Card>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[420px_minmax(0,1fr)]">
              {/* Lead list */}
              <div className="space-y-2.5 lg:max-h-[70vh] lg:overflow-y-auto lg:pr-1">
                {visible.map((lead) => {
                  const isActive = selected?.id === lead.id
                  return (
                    <button
                      key={lead.id}
                      type="button"
                      onClick={() => setSelectedId(lead.id)}
                      className={`w-full rounded-xl border p-4 text-left transition-all ${
                        isActive
                          ? 'border-[#111111] bg-[#111111] text-white shadow-sheet'
                          : 'border-border bg-card text-foreground hover:border-foreground/30 hover:bg-secondary/40'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <LeadAvatar
                          key={lead.id}
                          lead={lead}
                          className={`h-10 w-10 rounded-full ${isActive ? 'ring-2 ring-white/80' : 'ring-1 ring-border'}`}
                          fallbackClassName={isActive ? 'bg-white text-[#111111]' : 'bg-[#111111] text-white'}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold">
                              {lead.first_name} {lead.last_name}
                            </span>
                            <StatusBadge
                              label={STATUS_LABEL[lead.status] ?? lead.status}
                              tone={STATUS_TONE[lead.status] ?? 'neutral'}
                            />
                          </div>
                          <div className={`mt-1 text-xs font-medium ${isActive ? 'text-white/80' : 'text-gold-ink'}`}>
                            {consultationLabel(lead.consultation_type)}
                          </div>
                          <div className={`mt-2 space-y-1 text-xs ${isActive ? 'text-white/80' : 'text-muted-foreground'}`}>
                            {lead.phone ? (
                              <div className="flex items-center gap-1.5 truncate">
                                <Phone className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">{lead.phone}</span>
                              </div>
                            ) : null}
                            {lead.email ? (
                              <div className="flex items-center gap-1.5 truncate">
                                <Mail className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">{lead.email}</span>
                              </div>
                            ) : null}
                          </div>
                          <p className={`mt-2 line-clamp-2 text-xs leading-4 ${isActive ? 'text-white/70' : 'text-body-foreground'}`}>
                            {lead.message}
                          </p>
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>

              {/* Interactive CRM contact detail pane */}
              {selected ? (
                <Card className="h-fit">
                  <CardHeader className="border-b border-border pb-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-center gap-3.5">
                        <LeadAvatar
                          key={selected.id}
                          lead={selected}
                          className="h-12 w-12 rounded-full ring-1 ring-border"
                          fallbackClassName="bg-[#111111] text-white"
                        />
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <CardTitle className="text-xl">
                              {selected.first_name} {selected.last_name}
                            </CardTitle>
                            <StatusBadge
                              label={STATUS_LABEL[selected.status] ?? selected.status}
                              tone={STATUS_TONE[selected.status] ?? 'neutral'}
                            />
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <span className="font-medium text-foreground">
                              {consultationLabel(selected.consultation_type)}
                            </span>
                            <span aria-hidden>·</span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" /> {formatDateTime(selected.created_at)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          className="bg-blue-600 text-white hover:bg-blue-700"
                          disabled={!selected.email || converting}
                          onClick={() => handleSendEmailClick(selected)}
                        >
                          <Mail className="h-4 w-4" /> Send email
                        </Button>
                        {selected.converted_case_id ? (
                          <Button asChild size="sm" className="bg-blue-600 text-white hover:bg-blue-700">
                            <Link to={`/cases/${selected.converted_case_id}`}>
                              View case <ArrowUpRight className="h-3.5 w-3.5" />
                            </Link>
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            disabled={converting}
                            onClick={() => void handleConvertToCase(selected)}
                          >
                            <FolderPlus className="h-4 w-4" />
                            {converting ? 'Converting…' : 'Convert to case'}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Delete inquiry"
                          onClick={() => void handleDelete(selected)}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-6 pt-5">
                    {/* Interactive Profile, Phone & Email contact cards */}
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="flex items-center gap-3 rounded-xl border border-border bg-secondary/35 p-3">
                        <LeadAvatar
                          key={selected.id}
                          lead={selected}
                          className="h-9 w-9 rounded-lg"
                          fallbackClassName="bg-[#111111] text-white"
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Profile</div>
                          <div className="truncate text-sm font-medium text-foreground">
                            {selected.first_name} {selected.last_name}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/35 p-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#111111] text-white">
                            <Phone className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Phone</div>
                            {selected.phone ? (
                              <a href={`tel:${selected.phone}`} className="block truncate text-sm font-medium text-foreground hover:underline">
                                {selected.phone}
                              </a>
                            ) : (
                              <span className="text-xs text-muted-foreground">Not provided</span>
                            )}
                          </div>
                        </div>
                        {selected.phone ? (
                          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={() => void copyValue(selected.phone!, 'Phone number')} aria-label="Copy phone">
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/35 p-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#111111] text-white">
                            <Mail className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Email</div>
                            {selected.email ? (
                              <a href={`mailto:${selected.email}`} className="block truncate text-sm font-medium text-foreground hover:underline">
                                {selected.email}
                              </a>
                            ) : (
                              <span className="text-xs text-muted-foreground">Not provided</span>
                            )}
                          </div>
                        </div>
                        {selected.email ? (
                          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={() => void copyValue(selected.email!, 'Email address')} aria-label="Copy email">
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {/* Interactive CRM Pipeline stage buttons */}
                    <div className="space-y-2">
                      <Label className="text-xs uppercase tracking-wide text-muted-foreground">CRM Stage</Label>
                      <div className="flex flex-wrap gap-2">
                        {INQUIRY_STATUSES.map((st) => {
                          const current = selected.status === st.value
                          return (
                            <Button
                              key={st.value}
                              type="button"
                              size="sm"
                              disabled={updatingStatus}
                              variant={current ? 'default' : 'outline'}
                              className={current ? 'bg-[#111111] text-white hover:bg-[#111111]/90' : ''}
                              onClick={() => void handleStatusChange(selected.id, st.value)}
                            >
                              {st.label}
                            </Button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Inquiry message */}
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        <MessageSquareText className="h-3.5 w-3.5" />
                        Consultation request message
                      </div>
                      <div className="rounded-xl border border-border bg-card p-4 text-sm leading-relaxed text-body-foreground whitespace-pre-wrap">
                        {selected.message}
                      </div>
                    </div>

                    {/* CRM Follow-up notes */}
                    <div className="space-y-2">
                      <Label htmlFor="crm-notes" className="text-xs uppercase tracking-wide text-muted-foreground">
                        CRM Follow-up Notes
                      </Label>
                      <Textarea
                        id="crm-notes"
                        rows={3}
                        value={notesDraft}
                        onChange={(e) => setNotesDraft(e.target.value)}
                        placeholder="Record call outcomes, qualification notes, or next steps…"
                      />
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={savingNotes}
                          onClick={() => void handleSaveNotes()}
                        >
                          <Save className="h-3.5 w-3.5" />
                          {savingNotes ? 'Saving…' : 'Save notes'}
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ) : null}
            </div>
          )}
        </TabsContent>

        <TabsContent value="form" className="mt-0">
          <Card className="mx-auto max-w-2xl">
            <CardHeader>
              <CardTitle>Request a Consultation</CardTitle>
              <p className="text-sm text-muted-foreground">
                Submit a new website inquiry directly into the Supabase CRM database.
              </p>
            </CardHeader>
            <CardContent className="space-y-5">
              <InquiryFormFields
                firstName={firstName}
                lastName={lastName}
                phone={phone}
                email={email}
                consultationType={consultationType}
                message={message}
                onFirstName={setFirstName}
                onLastName={setLastName}
                onPhone={setPhone}
                onEmail={setEmail}
                onConsultationType={setConsultationType}
                onMessage={setMessage}
                idPrefix="tab"
              />
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={resetForm}>Clear</Button>
                <Button type="button" disabled={createInquiry.loading} onClick={() => void handleSubmitInquiry(false)}>
                  {createInquiry.loading ? 'Submitting…' : 'Submit inquiry'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="bg-popover max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Website Inquiry</DialogTitle>
            <DialogDescription>
              Log a consultation inquiry into the Supabase CRM pipeline.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <InquiryFormFields
              firstName={firstName}
              lastName={lastName}
              phone={phone}
              email={email}
              consultationType={consultationType}
              message={message}
              onFirstName={setFirstName}
              onLastName={setLastName}
              onPhone={setPhone}
              onEmail={setEmail}
              onConsultationType={setConsultationType}
              onMessage={setMessage}
              idPrefix="modal"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button disabled={createInquiry.loading} onClick={() => void handleSubmitInquiry(true)}>
              {createInquiry.loading ? 'Submitting…' : 'Submit inquiry'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(emailPromptLead)} onOpenChange={(v) => { if (!v) setEmailPromptLead(null) }}>
        <DialogContent className="bg-popover max-w-md">
          <DialogHeader>
            <DialogTitle>Send email to {emailPromptLead?.first_name} {emailPromptLead?.last_name}</DialogTitle>
            <DialogDescription>
              Gmail emails in LawFirm OS are logged to a case and sent after approval. Choose how you want to email {emailPromptLead?.email}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2 text-xs text-muted-foreground">
            <p>
              <strong>Convert &amp; Send via Gmail:</strong> Opens a case for this lead and opens the Gmail composer ({gmailConnected ? 'Gmail connected' : 'draft or connect Gmail first'}).
            </p>
            <p>
              <strong>Quick Mail App:</strong> Opens your default mail app directly without creating a case yet.
            </p>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => {
                if (!emailPromptLead?.email) return
                const target = emailPromptLead
                setEmailPromptLead(null)
                if (target.status === 'new') void handleStatusChange(target.id, 'contacted')
                window.location.href = `mailto:${encodeURIComponent(target.email!)}?subject=${encodeURIComponent(`Regarding your ${consultationLabel(target.consultation_type)} inquiry`)}`
              }}
            >
              Open mail app
            </Button>
            <Button
              disabled={converting}
              onClick={async () => {
                if (!emailPromptLead) return
                const target = emailPromptLead
                const newCaseId = await handleConvertToCase(target)
                setEmailPromptLead(null)
                if (newCaseId && target.email) {
                  setGmailCompose({ caseId: newCaseId, to: target.email })
                }
              }}
            >
              <Mail className="h-4 w-4" />
              {converting ? 'Opening…' : 'Convert & send via Gmail'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {LIVE_DATA && auth.activeOrganization?.id && gmailCompose ? (
        <GmailComposeDialog
          open={Boolean(gmailCompose)}
          onOpenChange={(v) => { if (!v) setGmailCompose(null) }}
          organizationId={auth.activeOrganization.id}
          caseId={gmailCompose.caseId}
          defaultTo={gmailCompose.to}
          gmailConnected={gmailConnected}
          onSaved={() => { void load() }}
        />
      ) : null}
    </div>
  )
}
