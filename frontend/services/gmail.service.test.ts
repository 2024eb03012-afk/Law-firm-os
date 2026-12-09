import { describe, expect, it } from 'vitest'
import { addressProblem, newIdempotencyKey } from './gmail.service'

describe('gmail.service helpers', () => {
  it('validates recipient email lists cleanly', () => {
    expect(addressProblem('', 'To', true)).toBe('To: add at least one address')
    expect(addressProblem('', 'Cc', false)).toBeNull()
    expect(addressProblem('alice@example.com, bob@firm.org', 'To', true)).toBeNull()
    expect(addressProblem('Alice <alice@example.com>', 'To', true)).toContain('not a valid email address')
    expect(addressProblem('bad-email', 'Cc', false)).toBe('Cc: "bad-email" is not a valid email address')
  })

  it('generates compose idempotency keys with compose- prefix', () => {
    const a = newIdempotencyKey()
    const b = newIdempotencyKey()
    expect(a).toMatch(/^compose-[0-9a-f]{32}$/)
    expect(a).not.toBe(b)
  })
})
