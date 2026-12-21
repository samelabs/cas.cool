import { describe, expect, it } from 'vitest'
import { normalizePrivatePage } from './pagination'

describe('normalizePrivatePage', () => {
  it('uses finite, bounded integer pages for list navigation', () => {
    expect(normalizePrivatePage(null)).toBe(1)
    expect(normalizePrivatePage('2')).toBe(2)
    expect(normalizePrivatePage('2.8')).toBe(2)
    expect(normalizePrivatePage('0')).toBe(1)
    expect(normalizePrivatePage('20000')).toBe(10000)
    expect(normalizePrivatePage('Infinity')).toBe(1)
  })
})
