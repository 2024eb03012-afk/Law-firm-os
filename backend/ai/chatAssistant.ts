// AI Command Center: case-scoped assistant chat grounded only in the selected
// case's permitted data. Conversation history is persisted.
import { loadCaseContext, contextToText, recordUsage, logActivity } from '../shared/caseContext'

type Params = { caseId: number; conversationId?: number; message: string }

type Msg = { role: string; content: string }

export default async function chatAssistant(req: { params: Params }) {
  const caseId = Number(req.params.caseId)
  const message = (req.params.message || '').trim()
  if (!caseId) return { error: 'Select a case first' }
  if (!message) return { error: 'Message is required' }

  const ctx = await loadCaseContext(caseId)
  if (!ctx) return { error: 'Case not found' }

  // Resolve or create the conversation.
  let conversationId = req.params.conversationId ? Number(req.params.conversationId) : null
  if (conversationId) {
    const check = await retoolDb.query<{ id: number }>('SELECT id FROM conversations WHERE id = $1', [conversationId])
    if (!check.data[0]) conversationId = null
  }
  if (!conversationId) {
    const ins = await retoolDb.query<{ id: number }>('INSERT INTO conversations (case_id, title) VALUES ($1,$2) RETURNING id', [caseId, message.slice(0, 60)])
    conversationId = ins.data[0]!.id
  }

  const historyRes = await retoolDb.query<Msg>('SELECT role, content FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC', [conversationId])
  const history = historyRes.data.slice(-10)

  await retoolDb.query('INSERT INTO messages (conversation_id, role, content) VALUES ($1,$2,$3)', [conversationId, 'user', message])

  const systemMessage = `You are the LawFirm OS assistant for a consumer law firm. Answer using ONLY the case data below. Clearly distinguish information that is directly in the records (cite the document or event name in parentheses) from assumptions or missing information. You are an operations assistant, not a lawyer: never state legal conclusions, never invent statutes, cases, or citations. If the user asks for a draft email or document, produce a clearly labeled AI-generated draft. Present answers in clean structured Markdown using headings (##), tables for case metadata or timelines, and concise lists.

CASE DATA (permitted context for case ${ctx.caseRow.case_number}):
${contextToText(ctx)}`

  let answer = ''
  let tokens = 0
  try {
    const result = await openai.chat.generate({
      systemMessage: systemMessage,
      messages: [
        ...history.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
        { role: 'user', content: message },
      ],
      model: 'gpt-4o-mini',
      temperature: 0.3,
    })
    answer = result.data.queryData.data
    tokens = result.data.queryData.metadata.tokenUsage?.totalTokens ?? 0
  } catch (e) {
    return { error: `AI provider call failed: ${e instanceof Error ? e.message : String(e)}`, conversationId }
  }

  // Sources: documents referenced in the answer.
  const sources = ctx.documents.filter((d) => answer.includes(d.name)).map((d) => d.name)
  await retoolDb.query('INSERT INTO messages (conversation_id, role, content, sources) VALUES ($1,$2,$3,$4)', [conversationId, 'assistant', answer, sources.length ? sources.join(', ') : null])

  await retoolDb.query('INSERT INTO ai_runs (case_id, run_type, agent_name, status, input_summary, output_summary, output, tokens_used, cost_estimate, model, simulated) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,FALSE)', [caseId, 'chat', 'Command Center Assistant', 'completed', message.slice(0, 200), answer.slice(0, 200), answer, tokens, (tokens * 0.0000022).toFixed(4), 'gpt-4o-mini'])
  await recordUsage('Command Center Assistant', 'chat', tokens || 1200, 'gpt-4o-mini', caseId, (tokens || 1200) * 0.0000022)
  await logActivity(caseId, 'Command Center Assistant', 'ai.chat', 'conversation', conversationId!, `Assistant answered: "${message.slice(0, 80)}"`)

  return { ok: true, conversationId, answer, sources, caseNumber: ctx.caseRow.case_number }
}
