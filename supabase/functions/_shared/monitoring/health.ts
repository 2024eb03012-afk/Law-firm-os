// Pure monitoring and health-evaluation helpers for the `health` Edge Function
// and production-readiness diagnostics. Kept Deno- and Node-compatible.

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy'

export type BasicHealthInput = {
  dbOk: boolean
  dbLatencyMs: number | null
  aiConfigured: boolean
  workerSecretConfigured: boolean
  timestamp?: string
}

export type DeepMetricsInput = {
  agentQueue: {
    queued: number
    running: number
    waitingApproval: number
    failedLast24h: number
    staleLeases: number
  }
  emailQueue: {
    pending: number
    retryScheduled: number
    unknownOutcome: number
    failed: number
  }
  aiRunsLast24h: {
    total: number
    failed: number
  }
  integrationsInError: number
  cronJobActive: boolean
  secrets: {
    anthropicApiKey: boolean
    agentWorkerSecret: boolean
    googleClientId: boolean
    googleClientSecret: boolean
    gmailTokenEncryptionKey: boolean
    aiAllowedOrigins: boolean
    inviteRedirectOrigins: boolean
  }
}

export type HealthReport = {
  ok: boolean
  status: HealthStatus
  timestamp: string
  checks: {
    database: { ok: boolean; latencyMs: number | null }
    aiConfigured: boolean
    workerSecretConfigured: boolean
  }
  warnings: string[]
  metrics?: DeepMetricsInput
}

export function timingSafeEqualText(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const x = enc.encode(a)
  const y = enc.encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  }
  return diff === 0
}

export function evaluateHealth(basic: BasicHealthInput, deep?: DeepMetricsInput | null): HealthReport {
  const timestamp = basic.timestamp ?? new Date().toISOString()
  const warnings: string[] = []

  if (!basic.dbOk) {
    warnings.push('Database connectivity check failed')
  }
  if (!basic.aiConfigured) {
    warnings.push('ANTHROPIC_API_KEY is not configured')
  }
  if (!basic.workerSecretConfigured) {
    warnings.push('AGENT_WORKER_SECRET is not configured')
  }

  let criticalDegradation = false

  if (deep) {
    if (deep.agentQueue.staleLeases > 0) {
      criticalDegradation = true
      warnings.push(`${deep.agentQueue.staleLeases} stale agent lease(s) detected`)
    }
    if (deep.emailQueue.unknownOutcome > 0) {
      criticalDegradation = true
      warnings.push(`${deep.emailQueue.unknownOutcome} email send(s) with unknown_outcome require review`)
    }
    if (!deep.cronJobActive) {
      warnings.push('pg_cron worker schedule is inactive or missing')
    }
    if (deep.integrationsInError > 0) {
      warnings.push(`${deep.integrationsInError} integration connection(s) in error state`)
    }
    if (deep.aiRunsLast24h.total >= 5 && deep.aiRunsLast24h.failed / deep.aiRunsLast24h.total >= 0.25) {
      criticalDegradation = true
      warnings.push(`Elevated 24h AI failure rate (${deep.aiRunsLast24h.failed}/${deep.aiRunsLast24h.total})`)
    }
    if (!deep.secrets.aiAllowedOrigins || !deep.secrets.inviteRedirectOrigins) {
      warnings.push('Production origin secrets (AI_ALLOWED_ORIGINS / INVITE_REDIRECT_ORIGINS) not explicitly set; localhost defaults active')
    }
  }

  let status: HealthStatus = 'healthy'
  if (!basic.dbOk) {
    status = 'unhealthy'
  } else if (!basic.aiConfigured || !basic.workerSecretConfigured || criticalDegradation || warnings.length > 0) {
    status = 'degraded'
  }

  return {
    ok: basic.dbOk,
    status,
    timestamp,
    checks: {
      database: { ok: basic.dbOk, latencyMs: basic.dbLatencyMs },
      aiConfigured: basic.aiConfigured,
      workerSecretConfigured: basic.workerSecretConfigured,
    },
    warnings,
    ...(deep ? { metrics: deep } : {}),
  }
}
