import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateHealth, timingSafeEqualText, type DeepMetricsInput } from './health.ts'

function cleanDeep(): DeepMetricsInput {
  return {
    agentQueue: { queued: 0, running: 0, waitingApproval: 1, failedLast24h: 0, staleLeases: 0 },
    emailQueue: { pending: 0, retryScheduled: 0, unknownOutcome: 0, failed: 0 },
    aiRunsLast24h: { total: 10, failed: 0 },
    integrationsInError: 0,
    cronJobActive: true,
    secrets: {
      anthropicApiKey: true,
      agentWorkerSecret: true,
      googleClientId: true,
      googleClientSecret: true,
      gmailTokenEncryptionKey: true,
      aiAllowedOrigins: true,
      inviteRedirectOrigins: true,
    },
  }
}

test('evaluateHealth reports healthy when DB, secrets, queues, and cron are nominal', () => {
  const report = evaluateHealth(
    {
      dbOk: true,
      dbLatencyMs: 12,
      aiConfigured: true,
      workerSecretConfigured: true,
      timestamp: '2026-12-09T00:00:00.000Z',
    },
    cleanDeep(),
  )
  assert.equal(report.ok, true)
  assert.equal(report.status, 'healthy')
  assert.deepEqual(report.warnings, [])
})

test('evaluateHealth reports unhealthy when DB check fails', () => {
  const report = evaluateHealth({
    dbOk: false,
    dbLatencyMs: null,
    aiConfigured: true,
    workerSecretConfigured: true,
  })
  assert.equal(report.ok, false)
  assert.equal(report.status, 'unhealthy')
  assert.match(report.warnings.join(' '), /Database connectivity/)
})

test('evaluateHealth flags stale leases, unknown email outcomes, and elevated AI error rate', () => {
  const deep = cleanDeep()
  deep.agentQueue.staleLeases = 2
  deep.emailQueue.unknownOutcome = 1
  deep.aiRunsLast24h = { total: 8, failed: 3 }
  deep.secrets.aiAllowedOrigins = false

  const report = evaluateHealth(
    { dbOk: true, dbLatencyMs: 9, aiConfigured: true, workerSecretConfigured: true },
    deep,
  )
  assert.equal(report.ok, true)
  assert.equal(report.status, 'degraded')
  assert.ok(report.warnings.some((w) => w.includes('stale agent lease')))
  assert.ok(report.warnings.some((w) => w.includes('unknown_outcome')))
  assert.ok(report.warnings.some((w) => w.includes('Elevated 24h AI failure rate')))
  assert.ok(report.warnings.some((w) => w.includes('AI_ALLOWED_ORIGINS')))
})

test('timingSafeEqualText matches only identical strings', () => {
  assert.equal(timingSafeEqualText('secret-123', 'secret-123'), true)
  assert.equal(timingSafeEqualText('secret-123', 'secret-124'), false)
  assert.equal(timingSafeEqualText('short', 'longer-secret'), false)
})
