// Unit tests for the LawFirm OS MCP server and client helpers.
//   node --test supabase/functions/_shared/mcp/mcp.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  KNIGHT_TOOLS, KNIGHT_TOOL_NAMES, decideCall, parseToolInput, redactArguments, runKnightTool,
  type CallFacts, type KnightData, type ToolRow,
} from './knight-tools.ts'
import { knightToolsSql } from './seed.ts'
import { assertSafeUrl, brainToolName, isPrivateAddress } from './safety.ts'

const CASE = '4ad84c6e-0000-4000-8000-000000000001'
const TASK = '4ad84c6e-0000-4000-8000-000000000002'

const tool = (over: Partial<ToolRow> = {}): ToolRow => ({
  id: 't1', name: 'search_cases', enabled: true, required_permission: null, allowed_roles: null, rate_limit_per_minute: 5, ...over,
})
const facts = (over: Partial<CallFacts> = {}): CallFacts => ({
  tool: tool(), memberRole: 'attorney', hasMcpUse: true, hasRequiredPermission: true,
  oauthClientId: null, clientApproved: true, callsLastMinute: 0, ...over,
})

test('the brief\'s ten tools are defined', () => {
  assert.deepEqual(KNIGHT_TOOL_NAMES.sort(), [
    'create_document_draft', 'create_task', 'draft_client_email', 'get_case_details', 'get_case_timeline',
    'get_document_metadata', 'get_pending_approvals', 'search_cases', 'search_documents', 'update_task',
  ])
  for (const t of Object.values(KNIGHT_TOOLS)) {
    if (!t.readOnly) assert.equal(t.enabledByDefault, false, `${t.name} writes, so it must start disabled`)
  }
  assert.equal(KNIGHT_TOOLS.draft_client_email.requiresApproval, true)
})

test('the migration installs exactly the tools defined in code', () => {
  const dir = path.resolve(import.meta.dirname, '../../../migrations')
  const latest = fs.readdirSync(dir).sort().reverse()
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    .find((sql) => sql.includes('function private.install_knight_mcp_tools'))
  assert.ok(latest, 'no migration installs the Knight MCP tools')
  assert.ok(latest.includes(knightToolsSql()), 'regenerate the seed: node supabase/functions/_shared/mcp/seed.ts')
})

test('authorization: allowed when every condition holds', () => {
  assert.deepEqual(decideCall(facts()), { allow: true })
})

test('authorization: each missing condition denies', () => {
  const cases: Array<[Partial<CallFacts>, string]> = [
    [{ memberRole: null }, 'denied'],
    [{ oauthClientId: 'c1', clientApproved: false }, 'denied'],
    [{ hasMcpUse: false }, 'denied'],
    [{ tool: null }, 'denied'],
    [{ tool: tool({ enabled: false }) }, 'denied'],
    [{ tool: tool({ allowed_roles: ['paralegal'] }) }, 'denied'],
    [{ tool: tool({ required_permission: 'tasks.manage' }), hasRequiredPermission: false }, 'denied'],
    [{ callsLastMinute: 5 }, 'rate_limited'],
  ]
  for (const [over, status] of cases) {
    const d = decideCall(facts(over))
    assert.equal(d.allow, false, JSON.stringify(over))
    if (!d.allow) assert.equal(d.status, status, JSON.stringify(over))
  }
  assert.equal(decideCall(facts({ oauthClientId: 'c1', clientApproved: true })).allow, true)
  assert.equal(decideCall(facts({ tool: tool({ allowed_roles: ['attorney'] }) })).allow, true)
})

test('input validation: strict, typed, with defaults', () => {
  assert.deepEqual(parseToolInput('search_cases', {}), { limit: 10 })
  assert.throws(() => parseToolInput('get_case_details', { case_id: 'abc' }), /case_id: must be a UUID/)
  assert.throws(() => parseToolInput('search_cases', { sql: 'select 1' }), /Unrecognized key/)
  assert.throws(() => parseToolInput('search_cases', { limit: 500 }), /limit/)
  assert.throws(() => parseToolInput('create_task', { title: 'x', due_date: 'tomorrow' }), /YYYY-MM-DD/)
  assert.throws(() => parseToolInput('drop_tables', {}), /Unknown tool/)
  assert.equal(parseToolInput('create_document_draft', { case_id: CASE, title: 'T', content: 'C' }).submit_for_approval, false)
})

function fakeData(over: Partial<KnightData> = {}): KnightData {
  const none = async () => null
  return {
    searchCases: async () => [], caseDetails: none, caseTimeline: none, searchChunks: async () => [],
    documentMetadata: none, pendingApprovals: async () => [], createTask: async (p) => ({ id: TASK, ...p }),
    updateTask: none, draftEmail: none, createDocumentDraft: async () => ({ id: 'd1', status: 'draft' }),
    ...over,
  }
}

test('handlers: not found and nothing to change are errors, not data', async () => {
  const r1 = await runKnightTool('get_case_details', { case_id: CASE }, fakeData(), null)
  assert.ok('error' in r1)
  const r2 = await runKnightTool('update_task', { task_id: TASK }, fakeData(), null)
  assert.ok('error' in r2 && /Nothing to change/.test(r2.error))
  const r3 = await runKnightTool('search_documents', { query: 'repair', match_count: 6 }, fakeData(), null)
  assert.ok('error' in r3, 'search without an embedder is an error')
})

test('handlers: drafts say nothing was sent or filed', async () => {
  const email = await runKnightTool('draft_client_email', { case_id: CASE, subject: 'S', body: 'B' },
    fakeData({ draftEmail: async () => ({ id: 'm1', status: 'pending_approval' }) }), null)
  assert.ok('data' in email && /Nothing was sent/.test(JSON.stringify(email.data)))
  assert.equal(email.caseId, CASE)
  const doc = await runKnightTool('create_document_draft', { case_id: CASE, title: 'T', content: 'C', submit_for_approval: true }, fakeData(), null)
  assert.ok('data' in doc && /Approval Center/.test(JSON.stringify(doc.data)))
})

test('audit arguments drop long free text', () => {
  const r = redactArguments({ case_id: CASE, body: 'x'.repeat(5000), subject: 'Hi' })
  assert.deepEqual(r, { case_id: CASE, body: '[5000 characters]', subject: 'Hi' })
})

test('external servers: private and internal addresses are refused', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip)
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip)

  const resolver = (map: Record<string, string[]>) => async (host: string, type: 'A' | 'AAAA') =>
    type === 'A' ? map[host] ?? [] : []
  await assert.rejects(assertSafeUrl('http://mcp.example.com/mcp', null), /https/)
  await assert.rejects(assertSafeUrl('https://localhost/mcp', null), /not reachable/)
  await assert.rejects(assertSafeUrl('https://169.254.169.254/latest', null), /Private/)
  await assert.rejects(assertSafeUrl('https://user:pw@mcp.example.com/', null), /credentials/)
  await assert.rejects(assertSafeUrl('https://evil.example.com/', resolver({ 'evil.example.com': ['10.0.0.5'] })), /private/)
  await assert.rejects(assertSafeUrl('https://nowhere.example.com/', resolver({})), /resolved/)
  const ok = await assertSafeUrl('https://mcp.example.com/mcp', resolver({ 'mcp.example.com': ['93.184.215.14'] }))
  assert.equal(ok.hostname, 'mcp.example.com')
})

test('external tool names stay within Claude\'s 64-character limit and are unique per server', () => {
  const a = brainToolName('9f3c1a22-0000-4000-8000-000000000000', 'search')
  const b = brainToolName('1b2c3d44-0000-4000-8000-000000000000', 'search')
  assert.equal(a, 'mcp_9f3c1a_search')
  assert.notEqual(a, b)
  assert.ok(brainToolName('9f3c1a22-0000-4000-8000-000000000000', 'x'.repeat(64)).length <= 64)
})
