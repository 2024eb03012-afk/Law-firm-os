#!/usr/bin/env node
// Step 12 Production-Readiness Checker for Legal AI OS
// Usage:
//   node scripts/prod-readiness.mjs            # local repo, security, build, unit & AI eval checks
//   node scripts/prod-readiness.mjs --remote   # also inspects linked Supabase project, secrets, health & advisors
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const args = new Set(process.argv.slice(2))
const checkRemote = args.has('--remote')

let failures = 0
let warnings = 0

function pass(label, detail = '') {
  console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`)
}
function warn(label, detail = '') {
  warnings++
  console.log(`WARN  ${label}${detail ? ` — ${detail}` : ''}`)
}
function fail(label, detail = '') {
  failures++
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
}

function run(cmd, cmdArgs, opts = {}) {
  return execFileSync(cmd, cmdArgs, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  }).trim()
}

// 1. Static repo & security config checks
try {
  const vercelCfg = JSON.parse(fs.readFileSync(path.resolve('frontend/vercel.json'), 'utf8'))
  const hasSpaRewrite = Array.isArray(vercelCfg.rewrites) && vercelCfg.rewrites.some((r) => r.destination === '/index.html')
  const headers = vercelCfg.headers?.[0]?.headers ?? []
  const headerKeys = new Set(headers.map((h) => h.key))
  if (
    hasSpaRewrite &&
    headerKeys.has('X-Content-Type-Options') &&
    headerKeys.has('X-Frame-Options') &&
    headerKeys.has('Referrer-Policy') &&
    headerKeys.has('Permissions-Policy')
  ) {
    pass('frontend/vercel.json', 'SPA rewrite + 4 security headers configured')
  } else {
    fail('frontend/vercel.json', 'missing SPA rewrite or required security headers')
  }
} catch (err) {
  fail('frontend/vercel.json', err instanceof Error ? err.message : String(err))
}

try {
  const gitignore = fs.readFileSync(path.resolve('.gitignore'), 'utf8')
  if (gitignore.includes('.env.*') && gitignore.includes('.backups/')) {
    pass('.gitignore', 'secrets (.env.*) and local backups (.backups/) ignored')
  } else {
    fail('.gitignore', 'missing .env.* or .backups/ ignore rule')
  }
} catch (err) {
  fail('.gitignore', String(err))
}

try {
  const tracked = run('git', ['ls-files'])
    .split('\n')
    .filter((f) => /(^|\/)\.env(\.local|\.prod.*)?$/i.test(f) && !f.endsWith('.env.example'))
  if (tracked.length === 0) {
    pass('Git env hygiene', 'zero environment files tracked in git')
  } else {
    fail('Git env hygiene', `tracked env files: ${tracked.join(', ')}`)
  }
} catch {
  warn('Git env hygiene', 'git ls-files unavailable')
}

// 2. Build, typecheck, Vitest, Edge Function + AI Eval suites, npm audit
try {
  run('npx', ['tsc', '-p', 'frontend/tsconfig.json', '--noEmit'])
  pass('TypeScript typecheck', '0 errors')
} catch (err) {
  fail('TypeScript typecheck', err?.stderr || err?.message)
}

try {
  run('npx', ['vitest', 'run'])
  pass('Frontend unit tests (vitest)', 'passed')
} catch (err) {
  fail('Frontend unit tests (vitest)', err?.stdout || err?.message)
}

const nodeTests = [
  'supabase/functions/_shared/invite.test.ts',
  'supabase/functions/_shared/ai/ai.test.ts',
  'supabase/functions/_shared/ai/brain.test.ts',
  'supabase/functions/_shared/ai/evals.test.ts',
  'supabase/functions/_shared/agents/agents.test.ts',
  'supabase/functions/_shared/mcp/mcp.test.ts',
  'supabase/functions/_shared/salesforce/salesforce.test.ts',
  'supabase/functions/_shared/gmail/gmail.test.ts',
  'supabase/functions/_shared/knowledge/knowledge.test.ts',
  'supabase/functions/_shared/monitoring/health.test.ts',
]
try {
  run('node', ['--test', ...nodeTests])
  pass('Edge Function + AI Eval suites', `${nodeTests.length} suites passed`)
} catch (err) {
  fail('Edge Function + AI Eval suites', err?.stdout || err?.stderr || err?.message)
}

try {
  run('npx', ['vite', 'build'], { cwd: path.resolve('frontend') })
  pass('Vite production build', 'clean client bundle')
} catch (err) {
  fail('Vite production build', err?.stdout || err?.stderr || err?.message)
}

try {
  run('npm', ['audit', '--omit=dev'])
  pass('Production dependency audit', '0 vulnerabilities')
} catch (err) {
  fail('Production dependency audit', err?.stdout || err?.message)
}

// 3. Optional remote verification
if (checkRemote) {
  try {
    const secretsRaw = run('npx', ['supabase', 'secrets', 'list'])
    const jsonStart = secretsRaw.indexOf('{')
    const parsed = JSON.parse(secretsRaw.slice(jsonStart))
    const names = new Set((parsed.secrets ?? []).map((s) => s.name))

    for (const reqSecret of ['ANTHROPIC_API_KEY', 'AGENT_WORKER_SECRET']) {
      if (names.has(reqSecret)) pass(`Secret ${reqSecret}`, 'configured')
      else fail(`Secret ${reqSecret}`, 'missing')
    }
    for (const prodSecret of ['AI_ALLOWED_ORIGINS', 'INVITE_REDIRECT_ORIGINS']) {
      if (names.has(prodSecret)) pass(`Secret ${prodSecret}`, 'configured for production URL')
      else warn(`Secret ${prodSecret}`, 'not set yet — set to your https://*.vercel.app domain before production go-live')
    }

    const advisorsRaw = run('npx', ['supabase', 'db', 'advisors', '--remote'])
    const advStart = advisorsRaw.indexOf('{')
    const advJson = JSON.parse(advisorsRaw.slice(advStart))
    const results = advJson.results ?? []
    const leakedPw = results.some((r) => r.name === 'auth_leaked_password_protection')
    if (leakedPw) {
      warn('Supabase Auth Leaked Password Protection', 'disabled — enable in Dashboard -> Authentication -> Password Security')
    } else {
      pass('Supabase Auth Leaked Password Protection', 'enabled')
    }

    const projectsRaw = run('npx', ['supabase', 'projects', 'list'])
    const pJson = JSON.parse(projectsRaw.slice(projectsRaw.indexOf('{')))
    const linked = (pJson.projects ?? []).find((p) => p.linked)
    if (linked?.ref) {
      const healthUrl = `https://${linked.ref}.supabase.co/functions/v1/health`
      const resp = await fetch(healthUrl)
      if (resp.ok) {
        const body = await resp.json()
        pass(`Live health endpoint (${healthUrl})`, `status=${body.status}, dbLatencyMs=${body.checks?.database?.latencyMs}`)
      } else {
        warn(`Live health endpoint (${healthUrl})`, `HTTP ${resp.status} (deploy with: npx supabase functions deploy health --use-api --no-verify-jwt)`)
      }
    }
  } catch (err) {
    fail('Remote Supabase verification', err instanceof Error ? err.message : String(err))
  }
}

console.log('')
console.log(`Summary: ${failures} failure(s), ${warnings} warning(s)`)
process.exit(failures > 0 ? 1 : 0)
