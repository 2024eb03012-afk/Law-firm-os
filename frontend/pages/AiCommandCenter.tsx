// AI Command Center: case-scoped chat assistant with persisted conversations.
// Live mode streams from the ai-chat Edge Function (Claude, with the matter's
// records and indexed documents); demo mode calls the local demo endpoint.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Save, ArrowUp, ThumbsUp, ThumbsDown, FolderOpen, FileSearch, ListChecks, CalendarRange, SearchCheck, Mail, ClipboardList, FileQuestion, History, Plus, Trash2, MessageSquare } from 'lucide-react'
import { ScalesMark } from '../components/KnightMark'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { toast } from '../lib/shadcn/sonner'
import { PageHeader, ReviewMark, IconTile } from '../components/ui-bits'
import { MarkdownMessage } from '../components/MarkdownMessage'
import { useAuth } from '../auth/AuthProvider'
import { useListCases } from '../hooks/backend/cases'
import { useChatAssistant, useDeleteDemoConversation, useGetDemoConversation, useListDemoConversations } from '../hooks/backend/ai'
import { useSaveDraft } from '../hooks/backend/drafts'
import type { CaseListResult, CaseListRow } from '../lib/api-types'
import { LIVE_DATA, asId, dataOrganization } from '../lib/live'
import { aiService } from '../services/ai.service'
import {
  COMMAND_CENTER_MODELS,
  DEFAULT_COMMAND_CENTER_MODEL,
  formatModelBadge,
  getCommandCenterModel,
} from '../lib/ai-models'
import {
  formatCitationLabel,
  formatHistoryTime,
  mapDemoConversations,
  mapDemoMessages,
  mapLiveConversations,
  mapLiveMessages,
  type ChatHistoryItem,
  type ChatTranscriptMessage,
  type DemoConversationRow,
  type DemoMessageRow,
} from '../lib/chat-history'

type ChatMessage = ChatTranscriptMessage

const TOOL_LABELS: Record<string, string> = {
  get_case_summary: 'Reading the matter summary',
  list_case_events: 'Reviewing the timeline',
  list_case_tasks: 'Reviewing tasks',
  list_case_documents: 'Listing documents',
  search_documents: 'Searching document text',
  read_document: 'Reading a document',
}

const SUGGESTIONS = [
  { text: 'Summarize this case.', icon: FileSearch },
  { text: 'What documents are missing?', icon: FileQuestion },
  { text: 'Create a timeline of repair events.', icon: CalendarRange },
  { text: 'Find inconsistencies in the uploaded records.', icon: SearchCheck },
  { text: 'Draft a client update email.', icon: Mail },
  { text: 'Prepare a case review summary.', icon: ClipboardList },
  { text: 'List pending tasks for this case.', icon: ListChecks },
]

export default function AiCommandCenter() {
  const { activeOrganization } = useAuth()
  const organizationId = activeOrganization?.id ?? dataOrganization()
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })
  const chat = useChatAssistant()
  const listDemoConvs = useListDemoConversations()
  const getDemoConv = useGetDemoConversation()
  const deleteDemoConv = useDeleteDemoConversation()
  const saveDraft = useSaveDraft()
  const [caseId, setCaseId] = useState<string>('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [conversationId, setConversationId] = useState<string | number | null>(null)
  const [history, setHistory] = useState<ChatHistoryItem[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyScope, setHistoryScope] = useState<'all' | 'case'>('all')
  const [loadingConvId, setLoadingConvId] = useState<string | null>(null)
  const [deletingConvId, setDeletingConvId] = useState<string | null>(null)
  const [streaming, setStreaming] = useState(false)
  const [activity, setActivity] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [selectedModelId, setSelectedModelId] = useState<string>(DEFAULT_COMMAND_CENTER_MODEL)
  const bottomRef = useRef<HTMLDivElement>(null)
  const selectedModel = useMemo(() => getCommandCenterModel(selectedModelId), [selectedModelId])

  const rows = useMemo(
    () => ((cases.data as CaseListResult | null)?.rows ?? []) as CaseListRow[],
    [cases.data],
  )

  const caseLookup = useMemo(() => {
    const map = new Map<string, { caseNumber: string; clientName: string }>()
    for (const r of rows) {
      map.set(String(r.id), { caseNumber: r.case_number, clientName: r.client_name })
    }
    return map
  }, [rows])

  const caseLookupRef = useRef(caseLookup)
  caseLookupRef.current = caseLookup

  const scopedCaseId = historyScope === 'case' && caseId ? caseId : null

  const loadHistory = useCallback(async () => {
    if (LIVE_DATA) {
      if (!organizationId) return
      setHistoryLoading(true)
      const res = await aiService.listConversations(organizationId, scopedCaseId, { purpose: 'chat' })
      setHistoryLoading(false)
      if (res.error) {
        toast.error(res.error)
        return
      }
      setHistory(mapLiveConversations(res.data ?? [], caseLookupRef.current))
      return
    }
    setHistoryLoading(true)
    const res = await listDemoConvs.trigger(scopedCaseId ? { caseId: Number(scopedCaseId) } : {})
    setHistoryLoading(false)
    if (res.error) return
    setHistory(mapDemoConversations((res.rows ?? []) as DemoConversationRow[]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId, scopedCaseId])

  useEffect(() => {
    cases.trigger({ pageSize: 50 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    loadHistory()
  }, [loadHistory])

  // Keep the newest message in view by scrolling the transcript itself, never
  // the window, so the page header stays put.
  useEffect(() => {
    if (messages.length === 0) return
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [messages])

  const startNewChat = () => {
    if (streaming || chat.loading) return
    setConversationId(null)
    setMessages([])
    setActivity(null)
  }

  const openConversation = async (item: ChatHistoryItem) => {
    if (streaming || chat.loading || loadingConvId) return
    setLoadingConvId(item.id)
    if (LIVE_DATA) {
      const res = await aiService.listMessages(item.id)
      setLoadingConvId(null)
      if (res.error || !res.data) {
        toast.error(res.error ?? 'Could not load conversation')
        return
      }
      setConversationId(item.id)
      if (item.caseId) setCaseId(item.caseId)
      const mapped = mapLiveMessages(res.data)
      setMessages(mapped)
      const lastModel = [...mapped].reverse().find((m) => m.role === 'assistant' && m.model)?.model
      if (lastModel) setSelectedModelId(getCommandCenterModel(lastModel).id)
      return
    }
    const res = await getDemoConv.trigger({ conversationId: Number(item.id) })
    setLoadingConvId(null)
    if (res.error || !Array.isArray(res.messages)) {
      toast.error(String(res.error ?? 'Could not load conversation'))
      return
    }
    setConversationId(Number(item.id))
    if (item.caseId) setCaseId(item.caseId)
    setMessages(mapDemoMessages(res.messages as DemoMessageRow[]))
  }

  const removeConversation = async (item: ChatHistoryItem) => {
    if (deletingConvId || streaming || chat.loading) return
    setDeletingConvId(item.id)
    if (LIVE_DATA) {
      const res = await aiService.deleteConversation(item.id)
      setDeletingConvId(null)
      if (res.error) {
        toast.error(res.error)
        return
      }
    } else {
      const res = await deleteDemoConv.trigger({ conversationId: Number(item.id) })
      setDeletingConvId(null)
      if (res.error) {
        toast.error(String(res.error))
        return
      }
    }
    setHistory((prev) => prev.filter((h) => h.id !== item.id))
    if (String(conversationId ?? '') === item.id) {
      setConversationId(null)
      setMessages([])
    }
    toast.success('Conversation deleted')
  }

  const send = async (text: string) => {
    const message = text.trim()
    if (!message) return
    if (!caseId) { toast.error('Select a case first'); return }
    if (!selectedModel.available) {
      toast.info(`${selectedModel.label} is coming soon. Select Claude Opus 5.5 or Gemini to chat.`)
      return
    }
    setInput('')
    setMessages((m) => [...m, { role: 'user', content: message }])
    if (LIVE_DATA) { await sendLive(message); return }
    const res = await chat.trigger({ caseId: Number(caseId), conversationId: conversationId ?? undefined, message })
    if (res.error) {
      toast.error(String(res.error))
      setMessages((m) => [...m, { role: 'assistant', content: `Error: ${String(res.error)}` }])
      return
    }
    setConversationId(Number(res.conversationId))
    setMessages((m) => [...m, { role: 'assistant', content: String(res.answer), sources: (res.sources as string[]) ?? [] }])
    loadHistory()
  }

  // Streams Claude's answer into the last message as it arrives.
  const sendLive = async (message: string) => {
    if (!organizationId) { toast.error('No active organization'); return }
    const patchLast = (patch: Partial<ChatMessage> | ((m: ChatMessage) => Partial<ChatMessage>)) =>
      setMessages((all) => {
        const next = [...all]
        const last = next[next.length - 1]
        if (last?.role === 'assistant') next[next.length - 1] = { ...last, ...(typeof patch === 'function' ? patch(last) : patch) }
        return next
      })
    setMessages((m) => [...m, { role: 'assistant', content: '', model: selectedModel.id, streaming: true }])
    setStreaming(true)
    setActivity(`Reading case records (${selectedModel.shortLabel})…`)
    const res = await aiService.streamMessage(
      {
        organizationId,
        caseId,
        conversationId: conversationId ? String(conversationId) : null,
        model: selectedModel.id,
        purpose: 'chat',
        message,
      },
      {
        onStart: (d) => {
          setConversationId(d.conversationId)
          loadHistory()
        },
        onDelta: (text) => { setActivity(null); patchLast((m) => ({ content: m.content + text })) },
        onToolCall: (d) => setActivity(`${TOOL_LABELS[d.name] ?? 'Working'}…`),
        onRefusal: (d) => setActivity(d.message),
      },
    )
    setStreaming(false)
    setActivity(null)
    if (res.error || !res.data) {
      const msg = res.error ?? 'The assistant could not answer'
      toast.error(msg)
      patchLast((m) => ({ content: m.content ? `${m.content}\n\n(Interrupted: ${msg})` : `Error: ${msg}`, streaming: false }))
      loadHistory()
      return
    }
    const done = res.data
    patchLast({
      content: done.text, streaming: false, model: done.model, messageId: done.messageId ?? null,
      sources: (done.citations ?? []).map(formatCitationLabel),
    })
    loadHistory()
  }

  const rate = async (index: number, messageId: string, value: 1 | -1) => {
    const current = messages[index]?.feedback ?? null
    const next = current === value ? null : value
    const res = await aiService.submitFeedback(messageId, next)
    if (res.error) { toast.error(res.error); return }
    setMessages((all) => all.map((m, i) => (i === index ? { ...m, feedback: next } : m)))
  }

  const saveResponse = async (content: string) => {
    if (!caseId) { toast.error('Select a case first'); return }
    const res = await saveDraft.trigger({ caseId: asId(caseId), docType: 'Internal Case Review', title: `Command Center response — ${new Date().toLocaleString()}`, content, aiGenerated: true })
    if (res.error) { toast.error(String(res.error)); return }
    toast.success('Response saved as an internal case review draft')
  }

  const selected = rows.find((r) => String(r.id) === caseId)

  return (
    <div>
      <PageHeader title="AI Command Center" />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="flex h-[72vh] min-h-[560px] flex-col">
          <CardContent className="flex min-h-0 flex-1 flex-col p-0">
            <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3.5">
              <FolderOpen className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} aria-hidden />
              <Select value={caseId} onValueChange={(v) => { setCaseId(v); setMessages([]); setConversationId(null) }}>
                <SelectTrigger className="h-9 w-80 max-w-full" aria-label="Case"><SelectValue placeholder="Select a case…" /></SelectTrigger>
                <SelectContent>
                  {rows.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>{r.case_number} — {r.client_name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selected ? <span className="hidden text-xs text-muted-foreground md:inline">{selected.case_type} · {selected.vehicle}</span> : null}
              <div className="ml-auto flex items-center gap-2">
                {conversationId ? (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {LIVE_DATA ? 'Saved to Supabase' : `Conversation ${conversationId}`}
                  </span>
                ) : null}
                {(messages.length > 0 || conversationId) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    disabled={streaming || chat.loading}
                    onClick={startNewChat}
                  >
                    <Plus className="h-3.5 w-3.5" /> New chat
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-6">
              {messages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                  <IconTile className="mb-2 h-16 w-16 ring-1 ring-gold/25 ring-offset-4 ring-offset-card [&_svg]:h-7 [&_svg]:w-7"><ScalesMark strokeWidth={1.25} /></IconTile>
                  <div className="knight-title text-[22px] text-foreground">How can I help with this case?</div>
                  <div className="mb-5 max-w-md text-[13px] leading-5 text-muted-foreground">
                    {caseId ? 'Answers cite the case records they rely on and mark anything assumed.' : 'Select a case above, then ask a question or start from a suggestion.'}
                  </div>
                  <div className="grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
                    {SUGGESTIONS.map((sug) => (
                      <button
                        key={sug.text}
                        onClick={() => send(sug.text)}
                        className="flex items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 text-left text-[13px] leading-5 text-body-foreground shadow-sheet transition-colors duration-150 hover:border-gold/40 hover:bg-gold-soft/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                      >
                        <sug.icon className="h-4 w-4 shrink-0 text-gold-ink" strokeWidth={1.5} />
                        {sug.text}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((m, i) => (
                  <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'gap-3'}`}>
                    {m.role === 'assistant' ? <IconTile className="mt-0.5 h-8 w-8 [&_svg]:h-4 [&_svg]:w-4"><ScalesMark /></IconTile> : null}
                    <div className={m.role === 'user' ? 'max-w-[75%] rounded-xl rounded-br-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground' : 'min-w-0 max-w-[85%] text-sm text-foreground'}>
                      {m.role === 'assistant' ? (
                        <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">LawFirm OS AI</span>
                          {m.model ? (
                            <>
                              <span aria-hidden>·</span>
                              <span className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary/70 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                                <img
                                  src={getCommandCenterModel(m.model).icon}
                                  alt=""
                                  className="h-3 w-3 rounded-sm object-contain"
                                />
                                {formatModelBadge(m.model)}
                              </span>
                            </>
                          ) : null}
                          <span aria-hidden>·</span>
                          <ReviewMark reviewed={false} /> Not reviewed
                        </div>
                      ) : null}
                      {m.role === 'assistant' ? (
                        m.content ? (
                          <MarkdownMessage content={m.content} />
                        ) : m.streaming ? (
                          <span className="text-muted-foreground">{activity ?? 'Thinking…'}</span>
                        ) : null
                      ) : (
                        <div className="whitespace-pre-wrap leading-[22px]">{m.content}</div>
                      )}
                      {m.sources && m.sources.length ? (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {m.sources.map((src) => <span key={src} className="inline-flex h-6 items-center rounded-md border border-border bg-secondary px-2 text-xs text-body-foreground">{src}</span>)}
                        </div>
                      ) : null}
                      {m.role === 'assistant' && !m.streaming ? (
                        <div className="-ml-2 mt-2 flex gap-1">
                          {m.messageId ? (
                            <>
                              <Button variant="ghost" size="sm" className={`h-7 px-2 text-xs ${m.feedback === 1 ? 'text-foreground' : ''}`} aria-pressed={m.feedback === 1} aria-label="Helpful" onClick={() => rate(i, m.messageId!, 1)}>
                                <ThumbsUp className="h-3 w-3" />
                              </Button>
                              <Button variant="ghost" size="sm" className={`h-7 px-2 text-xs ${m.feedback === -1 ? 'text-foreground' : ''}`} aria-pressed={m.feedback === -1} aria-label="Not helpful" onClick={() => rate(i, m.messageId!, -1)}>
                                <ThumbsDown className="h-3 w-3" />
                              </Button>
                            </>
                          ) : null}
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => { navigator.clipboard.writeText(m.content); toast.success('Copied') }}>
                            <Copy className="h-3 w-3" /> Copy
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => saveResponse(m.content)}>
                            <Save className="h-3 w-3" /> Save as draft
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
              <div ref={bottomRef} />
            </div>

            <div className="border-t border-border px-5 py-4">
              <form
                className="flex flex-wrap items-center gap-2 rounded-xl border border-input bg-card py-1.5 pl-3.5 pr-1.5 shadow-sheet transition-colors focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/15"
                onSubmit={(e) => { e.preventDefault(); send(input) }}
              >
                <ScalesMark className="h-4 w-4 shrink-0 text-gold-ink" />
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    !caseId
                      ? 'Select a case first'
                      : !selectedModel.available
                        ? `${selectedModel.label} is coming soon — switch model to chat`
                        : `Ask ${selectedModel.shortLabel} about this case…`
                  }
                  aria-label="Message"
                  className="h-9 min-w-[160px] flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
                <Select
                  value={selectedModelId}
                  onValueChange={(nextId) => {
                    const next = getCommandCenterModel(nextId)
                    setSelectedModelId(next.id)
                    if (!next.available) {
                      toast.info(`${next.label} is coming soon — OpenAI will be connected next.`)
                    }
                  }}
                  disabled={streaming || chat.loading}
                >
                  <SelectTrigger
                    aria-label="AI Model"
                    className="h-8 w-auto min-w-[148px] shrink-0 gap-2 rounded-lg border border-border bg-secondary/60 px-2.5 text-xs font-medium text-foreground shadow-none hover:bg-secondary"
                  >
                    <div className="flex items-center gap-1.5 truncate">
                      <img src={selectedModel.icon} alt="" className="h-3.5 w-3.5 shrink-0 rounded-sm object-contain" />
                      <span className="truncate">{selectedModel.shortLabel}</span>
                    </div>
                  </SelectTrigger>
                  <SelectContent align="end">
                    {COMMAND_CENTER_MODELS.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        <div className="flex items-center gap-2">
                          <img src={m.icon} alt="" className="h-4 w-4 shrink-0 rounded-sm object-contain" />
                          <span>{m.label}</span>
                          {m.statusBadge ? (
                            <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {m.statusBadge}
                            </span>
                          ) : null}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="submit"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  aria-label="Send"
                  disabled={chat.loading || streaming || !input.trim() || !selectedModel.available}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
              </form>
              <div className="mt-2 flex items-center justify-between px-1 text-xs text-muted-foreground">
                <span>
                  {chat.loading || streaming
                    ? (activity ?? 'Reading the case records…')
                    : !selectedModel.available
                      ? `${selectedModel.label} is coming soon. Switch to Claude Opus 5.5 or Gemini to send.`
                      : 'AI output is decision support and requires attorney review.'}
                </span>
                <span className="hidden text-[11px] sm:inline">
                  Active model: <strong className="font-medium text-foreground">{selectedModel.label}</strong>
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card className="flex flex-col lg:h-[72vh] lg:min-h-[560px]">
            <CardHeader className="shrink-0 pb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <IconTile tone="dark" className="h-9 w-9 [&_svg]:h-4 [&_svg]:w-4"><History /></IconTile>
                  <CardTitle>Chat history</CardTitle>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  disabled={streaming || chat.loading}
                  onClick={startNewChat}
                >
                  <Plus className="h-3.5 w-3.5" /> New
                </Button>
              </div>
              {caseId ? (
                <div className="mt-2.5 flex gap-1 rounded-lg bg-secondary p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setHistoryScope('all')}
                    className={`flex-1 rounded-md px-2.5 py-1 font-medium transition-colors ${historyScope === 'all' ? 'bg-card text-foreground shadow-sheet' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    All cases
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistoryScope('case')}
                    className={`flex-1 rounded-md px-2.5 py-1 font-medium transition-colors ${historyScope === 'case' ? 'bg-card text-foreground shadow-sheet' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    This case
                  </button>
                </div>
              ) : null}
            </CardHeader>
            <CardContent className="min-h-0 flex-1 overflow-hidden pt-0">
              {historyLoading && history.length === 0 ? (
                <div className="space-y-2 py-2">
                  <div className="h-12 animate-pulse rounded-lg bg-secondary/70" />
                  <div className="h-12 animate-pulse rounded-lg bg-secondary/50" />
                </div>
              ) : history.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-3 py-5 text-center">
                  <MessageSquare className="mb-1.5 h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                  <p className="text-xs font-medium text-foreground">No saved chats yet</p>
                  <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                    {LIVE_DATA ? 'Messages you send are automatically saved to Supabase.' : 'Conversations you start here appear in this list.'}
                  </p>
                </div>
              ) : (
                <div className="h-full max-h-80 space-y-1.5 overflow-y-auto pr-1 lg:max-h-none">
                  {history.map((item) => {
                    const active = String(conversationId ?? '') === item.id
                    const loading = loadingConvId === item.id
                    const resolvedCase = item.caseLabel ?? (item.caseId && caseLookup.get(item.caseId) ? `${caseLookup.get(item.caseId)!.caseNumber} · ${caseLookup.get(item.caseId)!.clientName}` : null)
                    return (
                      <div
                        key={item.id}
                        className={`group flex items-start gap-1.5 rounded-lg border p-2 transition-colors ${active ? 'border-foreground/30 bg-secondary' : 'border-transparent hover:border-border hover:bg-secondary/50'}`}
                      >
                        <button
                          type="button"
                          disabled={streaming || chat.loading || Boolean(loadingConvId)}
                          onClick={() => openConversation(item)}
                          className="min-w-0 flex-1 text-left focus-visible:outline-none"
                        >
                          <div className="truncate text-[13px] font-medium leading-5 text-foreground">
                            {loading ? 'Loading conversation…' : item.title}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            {resolvedCase ? <span className="truncate">{resolvedCase}</span> : <span>General</span>}
                            <span aria-hidden>·</span>
                            <span className="shrink-0 tabular-nums">{formatHistoryTime(item.timestamp)}</span>
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete conversation ${item.title}`}
                          disabled={deletingConvId === item.id || streaming || chat.loading}
                          onClick={(e) => { e.stopPropagation(); removeConversation(item) }}
                          className="mt-0.5 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
