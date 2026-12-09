import type { CommunicationRow } from './api-types'

export type InboxFilter = 'all' | 'sent' | 'outbox' | 'received'

export type InboxCounts = {
  all: number
  sent: number
  outbox: number
  received: number
}

const OUTBOX_STATUSES = new Set(['draft', 'pending_approval', 'approved', 'sending', 'failed'])

function isEmailRow(row: CommunicationRow): boolean {
  return !row.channel || row.channel === 'email'
}

export function isInboundEmail(row: CommunicationRow): boolean {
  return row.direction === 'inbound' || row.status === 'received'
}

export function isSentEmail(row: CommunicationRow): boolean {
  return row.status === 'sent'
}

export function isOutboxEmail(row: CommunicationRow): boolean {
  return !isInboundEmail(row) && OUTBOX_STATUSES.has(row.status)
}

export function summarizeInboxCounts(rows: readonly CommunicationRow[]): InboxCounts {
  const emailRows = rows.filter(isEmailRow)
  let sent = 0
  let outbox = 0
  let received = 0
  for (const r of emailRows) {
    if (isSentEmail(r)) sent++
    else if (isInboundEmail(r)) received++
    else if (isOutboxEmail(r)) outbox++
  }
  return { all: emailRows.length, sent, outbox, received }
}

export function filterEmailInbox(
  rows: readonly CommunicationRow[],
  filter: InboxFilter,
  searchQuery = '',
): CommunicationRow[] {
  const q = searchQuery.trim().toLowerCase()
  return rows
    .filter(isEmailRow)
    .filter((r) => {
      if (filter === 'sent') return isSentEmail(r)
      if (filter === 'outbox') return isOutboxEmail(r)
      if (filter === 'received') return isInboundEmail(r)
      return true
    })
    .filter((r) => {
      if (!q) return true
      const hay = [
        r.subject,
        r.body,
        r.to_address,
        r.from_address,
        r.cc_address,
        r.client_name,
        r.case_number,
        r.external_message_id,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
    .slice()
    .sort((a, b) => {
      const ta = Date.parse(a.sent_at || a.created_at) || 0
      const tb = Date.parse(b.sent_at || b.created_at) || 0
      return tb - ta
    })
}

export function formatInboxParty(row: CommunicationRow): string {
  if (isInboundEmail(row)) {
    return `From: ${row.from_address || row.client_name || 'Client'}`
  }
  return `To: ${row.to_address || row.client_name || 'Client on file'}`
}
