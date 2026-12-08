// AI Command Center: case-scoped chat assistant with persisted conversations.
import { useEffect, useRef, useState } from 'react'
import { Copy, Save, ArrowUp, FolderOpen, ShieldCheck, Lock, Check, FileSearch, ListChecks, CalendarRange, SearchCheck, Mail, ClipboardList, FileQuestion } from 'lucide-react'
import { ScalesMark } from '../components/KnightMark'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'
import { Button } from '../lib/shadcn/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../lib/shadcn/select'
import { toast } from '../lib/shadcn/sonner'
import { PageHeader, Banner, AiDisclaimer, ReviewMark, IconTile } from '../components/ui-bits'
import { useListCases } from '../hooks/backend/cases'
import { useChatAssistant } from '../hooks/backend/ai'
import { useSaveDraft } from '../hooks/backend/drafts'
import type { CaseListResult, CaseListRow } from '../lib/api-types'

type ChatMessage = { role: 'user' | 'assistant'; content: string; sources?: string[] }

const SUGGESTIONS = [
  { text: 'Summarize this case.', icon: FileSearch },
  { text: 'What documents are missing?', icon: FileQuestion },
  { text: 'Create a timeline of repair events.', icon: CalendarRange },
  { text: 'Find inconsistencies in the uploaded records.', icon: SearchCheck },
  { text: 'Draft a client update email.', icon: Mail },
  { text: 'Prepare a case review summary.', icon: ClipboardList },
  { text: 'List pending tasks for this case.', icon: ListChecks },
]

const CAPABILITIES = [
  'Summarize a matter from its records',
  'Identify missing documents and evidence',
  'Build timelines from repair and service events',
  'Flag inconsistencies across uploaded records',
  'Draft client emails for attorney approval (never sent)',
  'Save a response as an internal review draft',
]

export default function AiCommandCenter() {
  const cases = useListCases({ cachePolicy: 'stale-while-revalidate' })
  const chat = useChatAssistant()
  const saveDraft = useSaveDraft()
  const [caseId, setCaseId] = useState<string>('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [conversationId, setConversationId] = useState<number | null>(null)
  const [input, setInput] = useState('')
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    cases.trigger({ pageSize: 50 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep the newest message in view by scrolling the transcript itself, never
  // the window, so the page header stays put.
  useEffect(() => {
    if (messages.length === 0) return
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [messages])

  const rows = ((cases.data as CaseListResult | null)?.rows ?? []) as CaseListRow[]

  const send = async (text: string) => {
    const message = text.trim()
    if (!message) return
    if (!caseId) { toast.error('Select a case first'); return }
    setInput('')
    setMessages((m) => [...m, { role: 'user', content: message }])
    const res = await chat.trigger({ caseId: Number(caseId), conversationId: conversationId ?? undefined, message })
    if (res.error) {
      toast.error(String(res.error))
      setMessages((m) => [...m, { role: 'assistant', content: `Error: ${String(res.error)}` }])
      return
    }
    setConversationId(Number(res.conversationId))
    setMessages((m) => [...m, { role: 'assistant', content: String(res.answer), sources: (res.sources as string[]) ?? [] }])
  }

  const saveResponse = async (content: string) => {
    if (!caseId) { toast.error('Select a case first'); return }
    const res = await saveDraft.trigger({ caseId: Number(caseId), docType: 'Internal Case Review', title: `Command Center response — ${new Date().toLocaleString()}`, content })
    if (res.error) { toast.error(String(res.error)); return }
    toast.success('Response saved as an internal case review draft')
  }

  const selected = rows.find((r) => String(r.id) === caseId)

  return (
    <div>
      <PageHeader
        title="AI Command Center"
        subtitle="Ask questions about a selected case. The assistant sees only that case's permitted records and answers with source references where they exist."
      />
      <Banner icon={<ScalesMark />} title="Case-focused legal assistant">
        Responses are produced by the workspace's configured AI model over fictional demo data. Answers distinguish record-backed
        statements from assumptions and never give legal conclusions.
      </Banner>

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
              {conversationId ? <span className="ml-auto text-xs tabular-nums text-muted-foreground">Conversation {conversationId}</span> : null}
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
                        <div className="mb-1.5 flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">Knight AI</span>
                          <span aria-hidden>·</span>
                          <ReviewMark reviewed={false} /> Not reviewed
                        </div>
                      ) : null}
                      <div className="whitespace-pre-wrap leading-[22px]">{m.content}</div>
                      {m.sources && m.sources.length ? (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {m.sources.map((src) => <span key={src} className="inline-flex h-6 items-center rounded-md border border-border bg-secondary px-2 text-xs text-body-foreground">{src}</span>)}
                        </div>
                      ) : null}
                      {m.role === 'assistant' ? (
                        <div className="-ml-2 mt-2 flex gap-1">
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
                className="flex items-center gap-2 rounded-xl border border-input bg-card py-1.5 pl-3.5 pr-1.5 shadow-sheet transition-colors focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/15"
                onSubmit={(e) => { e.preventDefault(); send(input) }}
              >
                <ScalesMark className="h-4 w-4 shrink-0 text-gold-ink" />
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={caseId ? 'Ask about this case…' : 'Select a case first'}
                  aria-label="Message"
                  className="h-9 min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
                <Button type="submit" size="icon" className="h-9 w-9 shrink-0" aria-label="Send" disabled={chat.loading || !input.trim()}>
                  <ArrowUp className="h-4 w-4" />
                </Button>
              </form>
              <div className="mt-2 px-1 text-xs text-muted-foreground">
                {chat.loading ? 'Reading the case records…' : 'AI output is decision support and requires attorney review.'}
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center gap-3">
                <IconTile tone="dark" className="h-9 w-9 [&_svg]:h-4 [&_svg]:w-4"><ShieldCheck /></IconTile>
                <CardTitle>Data boundaries</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-[13px] leading-5 text-body-foreground">
              <div className="rounded-lg border border-gold/25 bg-gold-soft/70 p-3">
                <div className="flex items-center gap-2 font-medium text-foreground">
                  <Lock className="h-3.5 w-3.5 text-gold-ink" strokeWidth={1.5} /> Case-scoped
                </div>
                <p className="mt-1 text-xs leading-[18px]">
                  The assistant receives only the selected case's records: profile, vehicle, documents, timeline, tasks, and recent communications.
                </p>
              </div>
              <p>Conversation history is stored per conversation and reused as context.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle>Assistant capabilities</CardTitle></CardHeader>
            <CardContent>
              <ul className="space-y-2.5">
                {CAPABILITIES.map((c) => (
                  <li key={c} className="flex items-start gap-2.5 text-[13px] leading-5 text-body-foreground">
                    <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-success-soft text-success">
                      <Check className="h-3 w-3" strokeWidth={2} />
                    </span>
                    {c}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <AiDisclaimer>
            AI responses are decision support for operations staff. Legal decisions always stay with the attorney; consequential actions require approval.
          </AiDisclaimer>
        </div>
      </div>
    </div>
  )
}
