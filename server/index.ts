import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import { PGlite } from '@electric-sql/pglite'
import { createServer as createViteServer } from 'vite'
import { authenticate, supabaseAuthEnabled } from './auth'

type QueryResult<T = Record<string, unknown>> = { data: T[] }

// Initialize PGlite (embedded PostgreSQL) with local persistence
const dataDir = path.resolve(process.cwd(), '.local-pgdata')
fs.mkdirSync(dataDir, { recursive: true })
const db = new PGlite(dataDir)

// Serialize queries through a promise queue to keep WASM access safe under Promise.all
let queryQueue: Promise<unknown> = Promise.resolve()
function runQuery<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
  const next = queryQueue.then(async () => {
    const res = await db.query<T>(sql, params)
    return { data: res.rows }
  })
  queryQueue = next.catch(() => {})
  return next
}

;(globalThis as Record<string, unknown>).retoolDb = {
  query: runQuery,
}

async function callOpenAiApi(messages: Array<{ role: string; content: string }>, model = 'gpt-4o-mini', temperature = 0.3) {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) return null
  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, messages, temperature }),
  })
  if (!resp.ok) {
    const txt = await resp.text()
    throw new Error(`OpenAI HTTP ${resp.status}: ${txt}`)
  }
  const json = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>
    usage?: { total_tokens?: number }
  }
  return {
    text: json.choices?.[0]?.message?.content ?? '',
    tokens: json.usage?.total_tokens ?? 1200,
  }
}

function buildDemoAiResponse(prompt: string, userMessage?: string): string {
  const caseNumMatch = prompt.match(/(KL-[A-Z0-9-]+)/)
  const caseNum = caseNumMatch?.[1] ?? 'KL-DEMO-0001'
  const clientMatch = prompt.match(/Client:\s*([^\n(]+)/i)
  const clientName = clientMatch?.[1]?.trim() ?? 'Client'

  // Case Intelligence structured JSON response
  if (prompt.includes('"case_overview"') && prompt.includes('"recommended_next_steps"')) {
    return JSON.stringify(
      {
        case_overview: `Operational summary for ${caseNum} (${clientName}) generated from local demo case records. Requires attorney review before any action.`,
        key_facts: [
          {
            fact: `Matter ${caseNum} is active for ${clientName} with documented case and service records in the workspace database.`,
            source: `Case record ${caseNum}`,
            source_backed: true,
          },
          {
            fact: 'Additional corroborating repair invoices or mileage logs may need verification against dealer service records.',
            source: 'Operational review heuristic',
            source_backed: false,
          },
        ],
        evidence: {
          available: [
            { item: 'Intake record & case timeline entries', source: `Case ${caseNum} database record` },
          ],
          missing: [
            { item: 'Complete certified repair order packet', why_it_matters: 'Confirms repair dates, days out of service, and mileage progression.' },
          ],
        },
        timeline: [
          { date: new Date().toISOString().slice(0, 10), event: 'AI Case Intelligence review generated in local workspace', source: `Case ${caseNum}` },
        ],
        potential_issues: [
          {
            issue: 'Attorney verification required for record completeness',
            type: 'requires_attorney_review',
            detail: 'Confirm all repair visits, warranty documents, and client communications are attached prior to demand or filing.',
          },
        ],
        recommended_next_steps: [
          {
            step: 'Review missing evidence items and request updated service records if needed',
            rationale: 'Ensures timeline and repair attempt counts are fully supported by primary documents.',
            requires_approval: true,
          },
        ],
      },
      null,
      2,
    )
  }

  // Client Communication email draft
  if (prompt.includes('SUBJECT:') && prompt.includes('BODY:')) {
    const taskMatch = prompt.match(/task:\s*"([^"]+)"/i)
    const task = taskMatch?.[1] ?? 'Case update'
    return `SUBJECT: ${task} — ${caseNum}
BODY:
Dear ${clientName},

Thank you for staying in touch regarding your matter (${caseNum}). We are following up regarding: ${task}.

Please share any updated repair orders, mileage records, or dealership correspondence you have received so our team can keep your file current. [GAP: specify exact deadline or document list after attorney review]

Next operational steps:
1. Confirm receipt of this message and upload or reply with any new documents.
2. Our team will review the updated file and follow up on scheduling.

Best regards,
[Attorney Name], Knight Law Group`
  }

  // Document Generation draft
  if (prompt.includes('AI-GENERATED DRAFT — REQUIRES ATTORNEY REVIEW BEFORE ANY USE')) {
    return `AI-GENERATED DRAFT — REQUIRES ATTORNEY REVIEW BEFORE ANY USE

Matter: ${caseNum}
Client: ${clientName}

1. Summary of Matter Records
This draft was generated from the permitted case records available in Knight AI Workspace for ${caseNum}. All factual items should be verified against primary source documents prior to external use.

2. Key Factual & Evidence Notes
- Case Reference: ${caseNum}
- Client: ${clientName}
- [GAP: Confirm exact statutory/claim assertions and attach verified repair order dates]

3. Operational Next Steps
- Attorney review of supporting exhibits, vehicle repair history, and damage calculations.
- Approval via the Workspace Approval Center before any external delivery.`
  }

  // AI Command Center chat response
  const q = userMessage ?? 'case summary'
  return `Based on the local workspace records for **${caseNum}** (${clientName}):

- **Query addressed:** "${q}"
- **Record-backed status:** The matter file for ${caseNum} is loaded from the local PostgreSQL workspace database (Case record ${caseNum}).
- **Missing / unverified items:** If you need specific line-item mileage or repair dates not listed in the uploaded documents, please confirm them directly from the primary repair orders before taking any external step.

*(Local demo AI response — set \`OPENAI_API_KEY\` in your environment to use live OpenAI responses. Operational aid only, not legal advice.)*`
}

;(globalThis as Record<string, unknown>).openai = {
  text: {
    async generate(opts: { instruction: string; model?: string; temperature?: number }) {
      const live = await callOpenAiApi([{ role: 'user', content: opts.instruction }], opts.model, opts.temperature)
      const data = live?.text || buildDemoAiResponse(opts.instruction)
      return {
        data: {
          queryData: {
            data,
            metadata: { tokenUsage: { totalTokens: live?.tokens ?? 950 } },
          },
        },
      }
    },
  },
  chat: {
    async generate(opts: {
      systemMessage: string
      messages: Array<{ role: string; content: string }>
      model?: string
      temperature?: number
    }) {
      const allMessages = [{ role: 'system', content: opts.systemMessage }, ...opts.messages]
      const live = await callOpenAiApi(allMessages, opts.model, opts.temperature)
      const lastUserMsg = [...opts.messages].reverse().find((m) => m.role === 'user')?.content
      const data = live?.text || buildDemoAiResponse(opts.systemMessage, lastUserMsg)
      return {
        data: {
          queryData: {
            data,
            metadata: { tokenUsage: { totalTokens: live?.tokens ?? 820 } },
          },
        },
      }
    },
  },
}

// Import backend handlers after globals are initialized
const BACKEND_ROUTES: Record<string, () => Promise<{ default: (req: { params: Record<string, unknown>; user: { email: string; fullName: string } }) => Promise<unknown> }>> = {
  'ai/chatAssistant': () => import('../backend/ai/chatAssistant'),
  'ai/generateDraft': () => import('../backend/ai/generateDraft'),
  'ai/generateResearch': () => import('../backend/ai/generateResearch'),
  'ai/runCaseAnalysis': () => import('../backend/ai/runCaseAnalysis'),
  'analytics/getAnalytics': () => import('../backend/analytics/getAnalytics'),
  'approvals/listApprovals': () => import('../backend/approvals/listApprovals'),
  'approvals/resolveApproval': () => import('../backend/approvals/resolveApproval'),
  'caseEvents/createCaseEvent': () => import('../backend/caseEvents/createCaseEvent'),
  'cases/createCase': () => import('../backend/cases/createCase'),
  'cases/deleteCase': () => import('../backend/cases/deleteCase'),
  'cases/getCaseDetail': () => import('../backend/cases/getCaseDetail'),
  'cases/listCases': () => import('../backend/cases/listCases'),
  'cases/updateCase': () => import('../backend/cases/updateCase'),
  'comms/createCommunication': () => import('../backend/comms/createCommunication'),
  'comms/listCommunications': () => import('../backend/comms/listCommunications'),
  'documents/createDocument': () => import('../backend/documents/createDocument'),
  'documents/listDocuments': () => import('../backend/documents/listDocuments'),
  'documents/updateDocument': () => import('../backend/documents/updateDocument'),
  'drafts/listDrafts': () => import('../backend/drafts/listDrafts'),
  'drafts/saveDraft': () => import('../backend/drafts/saveDraft'),
  'integrations/listIntegrations': () => import('../backend/integrations/listIntegrations'),
  'integrations/updateIntegration': () => import('../backend/integrations/updateIntegration'),
  'overview/getOverview': () => import('../backend/overview/getOverview'),
  'research/listResearch': () => import('../backend/research/listResearch'),
  'settings/listUsers': () => import('../backend/settings/listUsers'),
  'setup/seedDatabase': () => import('../backend/setup/seedDatabase'),
  'tasks/createTask': () => import('../backend/tasks/createTask'),
  'tasks/updateTask': () => import('../backend/tasks/updateTask'),
  'workflows/listWorkflows': () => import('../backend/workflows/listWorkflows'),
  'workflows/runWorkflow': () => import('../backend/workflows/runWorkflow'),
  'workflows/updateWorkflowExecution': () => import('../backend/workflows/updateWorkflowExecution'),
}

async function main() {
  const { default: seedDatabase } = await import('../backend/setup/seedDatabase')
  const seedRes = await seedDatabase({ params: { force: false } })
  console.log('[DB]', seedRes)

  const app = express()
  app.use(express.json({ limit: '5mb' }))

  app.post('/api/backend/:group/:fn', async (req, res) => {
    const key = `${req.params.group}/${req.params.fn}`
    const loader = BACKEND_ROUTES[key]
    if (!loader) {
      res.status(404).json({ error: `Unknown backend endpoint: ${key}` })
      return
    }
    // Server-side check: route guards in the browser are not enough.
    const auth = await authenticate(req.get('authorization'))
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error })
      return
    }
    // Re-seeding replaces the demo data: administrators only.
    if (key === 'setup/seedDatabase' && !auth.user.isAdmin) {
      res.status(403).json({ error: 'Only organization owners and admins can reset demo data' })
      return
    }
    try {
      const mod = await loader()
      const result = await mod.default({
        params: (req.body ?? {}) as Record<string, unknown>,
        user: { email: auth.user.email, fullName: auth.user.fullName },
      })
      res.json(result)
    } catch (err) {
      console.error(`[API Error] ${key}:`, err)
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  const vite = await createViteServer({
    root: path.resolve(process.cwd(), 'frontend'),
    server: { middlewareMode: true },
    appType: 'spa',
  })
  app.use(vite.middlewares)

  const port = Number(process.env.PORT || 5173)
  app.listen(port, '127.0.0.1', () => {
    console.log(`Knight AI Workspace running at http://localhost:${port}`)
    console.log(supabaseAuthEnabled ? '[Auth] API requires a Supabase session with an active membership' : '[Auth] Supabase not configured: local demo mode, no sign-in')
  })
}

main().catch((err) => {
  console.error('Fatal startup error:', err)
  process.exit(1)
})
