import { describe, expect, it, vi } from 'vitest'
import { extractCASNumber, formatNumber, jsonLdScript, sanitizeUsername, timeAgo } from './utils'

describe('extractCASNumber', () => {
  it('extracts a valid CAS number from prose', () => {
    expect(extractCASNumber('dissolve ethanol 64-17-5 carefully')).toBe('64-17-5')
    expect(extractCASNumber('formaldehyde 50-00-0 in water')).toBe('50-00-0')
  })

  it('rejects malformed patterns', () => {
    expect(extractCASNumber('bad 1234-56-78')).toBeNull() // check digit must be one digit
    expect(extractCASNumber('too short 1-23-4')).toBeNull()
    expect(extractCASNumber('no cas here')).toBeNull()
  })
})

describe('sanitizeUsername', () => {
  it('lowercases, strips invalid chars, caps at 20', () => {
    expect(sanitizeUsername('Alice-Test!')).toBe('alicetest')
    expect(sanitizeUsername('A'.repeat(30))).toHaveLength(20)
  })
})

describe('jsonLdScript', () => {
  it('escapes < and U+2028/2029 so content cannot break out of a script tag', () => {
    const out = jsonLdScript({ x: '</script><script>alert(1)</script>', y: 'a\u2028b\u2029c' })
    expect(out).not.toContain('<')
    expect(out).toContain('\\u003c')
    expect(out).toContain('\\u2028')
    expect(out).toContain('\\u2029')
  })
})

describe('formatNumber', () => {
  it('formats numbers compactly', () => {
    expect(formatNumber(0)).toBe('0')
    expect(formatNumber(999)).toBe('999')
    expect(formatNumber(1000)).toBe('1.0K')
    expect(formatNumber(1500)).toBe('1.5K')
    expect(formatNumber(1000000)).toBe('1.0M')
  })
})

describe('timeAgo', () => {
  it('preserves native archive labels, year boundaries and invalid-date behavior', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 8, 21, 12))
      for (const date of [new Date(2026, 5, 4, 0, 1), new Date(2025, 11, 31, 23, 59)]) {
        const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }
        if (date.getFullYear() !== 2026) options.year = 'numeric'
        expect(timeAgo(date)).toBe(date.toLocaleDateString('en-US', options))
        expect(timeAgo(date.toISOString())).toBe(timeAgo(date))
      }
      expect(timeAgo('invalid')).toBe(new Date(NaN).toLocaleDateString('en-US'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps one serialized initial epoch and UTC boundary independent of the live clock', () => {
    vi.useFakeTimers()
    try {
      const epoch = Date.UTC(2026, 0, 1, 0, 1)
      const recent = new Date(epoch - 119_000)
      const archived = new Date(Date.UTC(2025, 11, 31, 23, 30))
      const first = timeAgo(recent, epoch)
      expect(first).toBe('1m')
      vi.setSystemTime(epoch + 181_000)
      expect(timeAgo(recent, epoch)).toBe(first)
      expect(timeAgo(recent)).toBe('5m')
      const nextYear = Date.UTC(2026, 0, 10, 12)
      expect(timeAgo(archived, nextYear)).toBe('Dec 31, 2025')
    } finally {
      vi.useRealTimers()
    }
  })

  it('returns relative time tokens from i18n dictionary', () => {
    const now = new Date()
    expect(timeAgo(now)).toBe('now')
    expect(timeAgo(new Date(now.getTime() - 120_000))).toBe('2m')
    expect(timeAgo(new Date(now.getTime() - 7200_000))).toBe('2h')
    expect(timeAgo(new Date(now.getTime() - 86400_000 * 3))).toBe('3d')
  })
})
