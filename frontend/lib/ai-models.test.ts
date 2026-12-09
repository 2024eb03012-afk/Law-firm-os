import { describe, expect, it } from 'vitest'
import { summarizeAiModelsUsage } from './ai-models'

describe('summarizeAiModelsUsage', () => {
  it('always returns Claude, Gemini, and GPT Astra 6 with icons and zeroed stats when empty', () => {
    const out = summarizeAiModelsUsage([])
    expect(out.map((m) => m.family)).toEqual(['claude', 'gemini', 'openai'])
    expect(out.every((m) => Boolean(m.icon))).toBe(true)
    expect(out.every((m) => m.runs === 0 && m.tokens === 0 && m.sharePct === 0)).toBe(true)
    expect(out[2]?.statusBadge).toBe('Coming soon')
  })

  it('aggregates multiple model variants into Claude, Gemini, and GPT totals', () => {
    const out = summarizeAiModelsUsage([
      { model: 'claude-opus-5-5', runs: 6, tokens: 120000, cost: '0.8400' },
      { model: 'claude-sonnet-5-5', runs: 2, tokens: 20000, cost: '0.1000' },
      { model: 'gemini-3-flash-preview', runs: 2, tokens: 40000, cost: '0.0600' },
    ])

    expect(out[0]?.runs).toBe(8)
    expect(out[0]?.tokens).toBe(140000)
    expect(out[0]?.cost).toBeCloseTo(0.94, 4)
    expect(out[0]?.sharePct).toBe(80)
    expect(out[0]?.modelsUsed).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5'])

    expect(out[1]?.runs).toBe(2)
    expect(out[1]?.tokens).toBe(40000)
    expect(out[1]?.cost).toBeCloseTo(0.06, 4)
    expect(out[1]?.sharePct).toBe(20)

    expect(out[2]?.runs).toBe(0)
    expect(out[2]?.sharePct).toBe(0)
  })
})
