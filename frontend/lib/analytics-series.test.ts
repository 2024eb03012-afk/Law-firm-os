import { describe, expect, it } from 'vitest'
import { buildDailyUsageSeries } from './analytics-series'

describe('buildDailyUsageSeries', () => {
  it('returns empty array when no usage records exist', () => {
    expect(buildDailyUsageSeries([], 30)).toEqual([])
  })

  it('backfills every day in the window so a single active day draws a full timeline', () => {
    const out = buildDailyUsageSeries(
      [{ usage_date: '2026-12-08', tokens: 130119, cost: '0.97' }],
      7,
      new Date('2026-12-09T12:00:00Z'),
    )
    expect(out).toHaveLength(7)
    expect(out.map((p) => p.isoDate)).toEqual([
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
    ])
    expect(out.find((p) => p.isoDate === '2026-12-08')?.tokens).toBe(130119)
    expect(out.find((p) => p.isoDate === '2026-12-07')?.tokens).toBe(0)
  })
})
