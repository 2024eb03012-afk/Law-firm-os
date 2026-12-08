// Shared domain helpers for Knight AI Workspace.

export const CASE_STATUS_LABELS: Record<string, string> = {
  intake: 'Intake',
  active: 'Active',
  under_review: 'Under Review',
  demand_sent: 'Demand Sent',
  settlement_discussions: 'Settlement Discussions',
  litigation: 'Litigation',
  closed_won: 'Closed — Won',
  closed_lost: 'Closed — Lost',
}

export const DOC_STATUS_LABELS: Record<string, string> = {
  uploaded: 'Uploaded',
  processing: 'Processing',
  processed: 'Processed',
  needs_review: 'Needs Review',
  failed: 'Failed',
}

export const APPROVAL_TYPE_LABELS: Record<string, string> = {
  legal_draft: 'Legal Draft',
  email_draft: 'Email Draft',
  case_analysis: 'Case Analysis',
  document_classification: 'Document Classification',
  case_update: 'Case Update',
  workflow_action: 'Workflow Action',
}

export const AI_RUN_TYPE_LABELS: Record<string, string> = {
  case_analysis: 'Case analysis',
  document_summary: 'Document analyzed',
  email_draft: 'Client email drafted',
  research: 'Research session',
  chat: 'Command Center question',
  document_generation: 'Document generated',
  case_review: 'Case review report',
}

export const PRIORITY_LABELS: Record<string, string> = { high: 'High', medium: 'Medium', low: 'Low' }

export function formatDate(value?: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  if (isNaN(d.getTime())) return value
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  if (isNaN(d.getTime())) return value
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function formatBytes(bytes?: number | null): string {
  if (!bytes && bytes !== 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatMoney(value?: string | number | null): string {
  const n = typeof value === 'string' ? Number(value) : value
  if (n === null || n === undefined || isNaN(Number(n))) return '—'
  return Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
}

// Date-only strings ("2026-12-10") are calendar days, not UTC instants.
export function parseDay(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value)
}

export function relativeDays(value?: string | null): string {
  if (!value) return ''
  const d = parseDay(value)
  if (isNaN(d.getTime())) return ''
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((startOf(d) - startOf(new Date())) / 86400000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  return diff > 0 ? `in ${diff} days` : `${Math.abs(diff)} days ago`
}

export function titleize(value?: string | null): string {
  if (!value) return '—'
  return value.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}
