export type RawUsageDay = {
  usage_date: string
  tokens: number
  cost: string | number
}

export type DailyUsagePoint = {
  isoDate: string
  date: string
  tokens: number
  cost: number
}

/**
 * Fills every calendar day across the requested window when at least one usage
 * record exists so charts draw a continuous timeline instead of a single dot.
 */
export function buildDailyUsageSeries(
  usageByDay: RawUsageDay[],
  windowDays: number,
  anchorDate: Date = new Date(),
): DailyUsagePoint[] {
  if (!usageByDay || usageByDay.length === 0) return []

  const byIso = new Map<string, { tokens: number; cost: number }>()
  let maxMs = Date.UTC(anchorDate.getUTCFullYear(), anchorDate.getUTCMonth(), anchorDate.getUTCDate())

  for (const row of usageByDay) {
    const iso = row.usage_date.slice(0, 10)
    const prev = byIso.get(iso) ?? { tokens: 0, cost: 0 }
    byIso.set(iso, {
      tokens: prev.tokens + Number(row.tokens || 0),
      cost: prev.cost + Number(row.cost || 0),
    })
    const parsed = Date.parse(`${iso}T00:00:00Z`)
    if (!Number.isNaN(parsed) && parsed > maxMs) maxMs = parsed
  }

  const days = Math.max(2, Math.min(365, Math.floor(windowDays || 30)))
  const out: DailyUsagePoint[] = []
  const oneDayMs = 86_400_000

  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(maxMs - i * oneDayMs)
    const isoDate = dt.toISOString().slice(0, 10)
    const entry = byIso.get(isoDate)
    out.push({
      isoDate,
      date: dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      tokens: entry ? entry.tokens : 0,
      cost: entry ? Math.round(entry.cost * 1000) / 1000 : 0,
    })
  }
  return out
}
