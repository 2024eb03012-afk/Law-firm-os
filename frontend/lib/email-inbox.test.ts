import { describe, expect, it } from 'vitest'
import type { CommunicationRow } from './api-types'
import { filterEmailInbox, formatInboxParty, summarizeInboxCounts } from './email-inbox'

const SAMPLE_ROWS: CommunicationRow[] = [
  {
    id: '1',
    case_id: 'c1',
    direction: 'outbound',
    channel: 'email',
    subject: 'Law os testing',
    body: 'test mail',
    status: 'sent',
    created_by: 'Punit',
    ai_generated: false,
    created_at: '2026-12-09T09:00:00Z',
    sent_at: '2026-12-09T09:05:00Z',
    send_via: 'gmail',
    from_address: 'sunbloomai@gmail.com',
    to_address: 'client@example.com',
    external_message_id: '1a25979de982d892',
    case_number: 'KL-2026-0001',
    client_name: 'Jordan Rivera',
  },
  {
    id: '2',
    case_id: 'c1',
    direction: 'outbound',
    channel: 'email',
    subject: 'Missing Repair Orders',
    body: 'Please share RO #2.',
    status: 'pending_approval',
    created_by: 'AI',
    ai_generated: true,
    created_at: '2026-12-09T10:00:00Z',
    to_address: 'client@example.com',
    case_number: 'KL-2026-0001',
    client_name: 'Jordan Rivera',
  },
  {
    id: '3',
    case_id: 'c2',
    direction: 'inbound',
    channel: 'email',
    subject: 'Re: Purchase Contract',
    body: 'Attached is my contract.',
    status: 'received',
    created_by: null,
    ai_generated: false,
    created_at: '2026-12-09T11:00:00Z',
    from_address: 'elena@example.com',
    case_number: 'APL-2026-1042',
    client_name: 'Elena Morales',
  },
]

describe('email-inbox helpers', () => {
  it('counts sent, outbox, received, and total email rows accurately', () => {
    expect(summarizeInboxCounts(SAMPLE_ROWS)).toEqual({
      all: 3,
      sent: 1,
      outbox: 1,
      received: 1,
    })
  })

  it('filters by inbox folder and search query and sorts newest first', () => {
    expect(filterEmailInbox(SAMPLE_ROWS, 'all').map((r) => r.id)).toEqual(['3', '2', '1'])
    expect(filterEmailInbox(SAMPLE_ROWS, 'sent').map((r) => r.id)).toEqual(['1'])
    expect(filterEmailInbox(SAMPLE_ROWS, 'outbox').map((r) => r.id)).toEqual(['2'])
    expect(filterEmailInbox(SAMPLE_ROWS, 'received').map((r) => r.id)).toEqual(['3'])
    expect(filterEmailInbox(SAMPLE_ROWS, 'all', '1a25979de982d892').map((r) => r.id)).toEqual(['1'])
    expect(filterEmailInbox(SAMPLE_ROWS, 'all', 'elena@example.com').map((r) => r.id)).toEqual(['3'])
  })

  it('formats sender or recipient party cleanly', () => {
    expect(formatInboxParty(SAMPLE_ROWS[0]!)).toBe('To: client@example.com')
    expect(formatInboxParty(SAMPLE_ROWS[2]!)).toBe('From: elena@example.com')
  })
})
