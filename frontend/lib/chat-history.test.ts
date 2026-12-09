import { describe, expect, it } from 'vitest'
import {
  formatHistoryTime,
  mapDemoConversations,
  mapDemoMessages,
  mapLiveConversations,
  mapLiveMessages,
} from './chat-history'

describe('chat-history mapping', () => {
  it('maps Supabase ai_messages rows and skips non-chat tool/system rows', () => {
    const out = mapLiveMessages([
      {
        id: 'm1',
        role: 'user',
        text_content: 'Summarize this case.',
        model: null,
        stop_reason: null,
        citations: [],
        feedback: null,
        feedback_note: null,
        created_at: '2026-12-08T10:00:00Z',
      },
      {
        id: 'm2',
        role: 'tool',
        text_content: 'tool result',
        model: null,
        stop_reason: null,
        citations: [],
        feedback: null,
        feedback_note: null,
        created_at: '2026-12-08T10:00:01Z',
      },
      {
        id: 'm3',
        role: 'assistant',
        text_content: '## Summary',
        model: 'claude-sonnet-4-5',
        stop_reason: 'end_turn',
        citations: [
          {
            index: 1,
            documentId: 'd1',
            chunkId: 'c1',
            title: 'Repair Order #1',
            chunkIndex: 0,
            pageFrom: 2,
            pageTo: 3,
            similarity: 0.9,
            excerpt: 'Slipping',
          },
        ],
        feedback: 1,
        feedback_note: null,
        created_at: '2026-12-08T10:00:02Z',
      },
    ])

    expect(out).toEqual([
      { role: 'user', content: 'Summarize this case.', sources: undefined, model: null, messageId: 'm1', feedback: null },
      { role: 'assistant', content: '## Summary', sources: ['[1] Repair Order #1, pp. 2–3'], model: 'claude-sonnet-4-5', messageId: 'm3', feedback: 1 },
    ])
  })

  it('maps Supabase and demo conversations with fallback titles and case labels', () => {
    const lookup = new Map([['case-1', { caseNumber: 'KL-2026-0001', clientName: 'Jordan Rivera' }]])
    const live = mapLiveConversations(
      [
        {
          id: 'conv-1',
          title: '   ',
          purpose: 'chat',
          case_id: 'case-1',
          model: 'claude',
          last_message_at: '2026-12-08T12:00:00Z',
          created_at: '2026-12-08T11:00:00Z',
        },
      ],
      lookup,
    )
    expect(live[0]).toEqual({
      id: 'conv-1',
      caseId: 'case-1',
      title: 'Untitled conversation',
      caseLabel: 'KL-2026-0001 · Jordan Rivera',
      timestamp: '2026-12-08T12:00:00Z',
    })

    const demo = mapDemoConversations([
      { id: 7, case_id: 2, title: 'Missing docs check', created_at: '2026-12-08T11:00:00Z', case_number: 'APL-2026-1042', client_name: 'Elena Morales' },
    ])
    expect(demo[0]?.id).toBe('7')
    expect(demo[0]?.caseLabel).toBe('APL-2026-1042 · Elena Morales')

    const demoMsgs = mapDemoMessages([
      { id: 1, role: 'assistant', content: 'Done', sources: 'RO-1.pdf, Invoice.pdf', created_at: '2026-12-08T11:00:00Z' },
    ])
    expect(demoMsgs[0]?.sources).toEqual(['RO-1.pdf', 'Invoice.pdf'])
  })

  it('formats relative history timestamps', () => {
    const now = Date.parse('2026-12-09T02:00:00Z')
    expect(formatHistoryTime('2026-12-09T01:59:45Z', now)).toBe('Just now')
    expect(formatHistoryTime('2026-12-09T01:45:00Z', now)).toBe('15m ago')
    expect(formatHistoryTime('2026-12-08T23:00:00Z', now)).toBe('3h ago')
    expect(formatHistoryTime('2026-12-08T01:00:00Z', now)).toBe('Yesterday')
  })
})
