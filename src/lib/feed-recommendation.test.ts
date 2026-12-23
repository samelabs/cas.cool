import { describe, expect, it } from 'vitest'
import { rankRecommendationWindow, type RecommendationCandidate } from './feed-recommendation'
import { decodeRecommendationCursor, encodeRecommendationCursor, validateTimelineCursor } from './pagination'

const now = new Date('2026-12-22T12:00:00.000Z')
const candidate = (id: string, authorId: string, hours: number, likes = 0, following = false): RecommendationCandidate => ({
  id, authorId, createdAt: new Date(now.getTime() - hours * 3600_000),
  likeCount: likes, replyCount: 0, repostCount: 0, bookmarkCount: 0, following,
})

describe('bounded recommendation ranking', () => {
  it('uses engagement and freshness while keeping a cold-start post eligible', () => {
    const rows = [candidate('old', 'a', 72, 2), candidate('fresh', 'b', 0), candidate('engaged', 'c', 2, 12)]
    const ranked = rankRecommendationWindow(rows, now)
    expect(ranked.map(p => p.id)).toEqual(['engaged', 'fresh', 'old'])
    expect(rows.map(p => p.id)).toEqual(['old', 'fresh', 'engaged'])
  })

  it('spreads authors without dropping their remaining candidates', () => {
    const rows = [
      candidate('a1', 'a', 1, 50), candidate('a2', 'a', 1, 49),
      candidate('a3', 'a', 1, 48), candidate('b1', 'b', 1, 2),
      candidate('c1', 'c', 1),
    ]
    const ranked = rankRecommendationWindow(rows, now)
    expect(ranked.slice(0, 3).map(p => p.authorId)).toEqual(['a', 'b', 'c'])
    expect(new Set(ranked.map(p => p.id))).toEqual(new Set(rows.map(p => p.id)))
  })

  it('follows are a soft preference and ties resolve deterministically', () => {
    const rows = [candidate('a', 'a', 1), candidate('b', 'b', 1, 0, true), candidate('c', 'c', 1)]
    expect(rankRecommendationWindow(rows, now).map(p => p.id)).toEqual(['b', 'c', 'a'])
    expect(rankRecommendationWindow([...rows].reverse(), now).map(p => p.id)).toEqual(['b', 'c', 'a'])
  })
})

describe('opaque recommendation continuation', () => {
  const state = { boundary: { time: now.toISOString(), id: 'boundary' }, remaining: ['p2', 'p3'], hasMore: true }

  it('round-trips same-viewer data while retaining legacy cursor formats', () => {
    const token = encodeRecommendationCursor(state, 'viewer')
    expect(decodeRecommendationCursor(token, 'viewer')).toEqual(state)
    expect(validateTimelineCursor(token, 'foryou', false, 'viewer')).toBe(true)
    expect(validateTimelineCursor(now.toISOString(), 'foryou')).toBe(true)
    expect(validateTimelineCursor(now.toISOString() + '|old', 'foryou')).toBe(true)
    expect(validateTimelineCursor(now.toISOString() + '|old', 'latest')).toBe(true)
  })

  it('does not admit a changed token, wrong account, other tab or other filter', () => {
    const token = encodeRecommendationCursor(state, 'viewer')
    expect(decodeRecommendationCursor(token, 'another')).toBeNull()
    expect(validateTimelineCursor(token, 'latest', false, 'viewer')).toBe(false)
    expect(validateTimelineCursor(token, 'foryou', true, 'viewer')).toBe(false)
    const pieces = token.split('.')
    pieces[2] = (pieces[2].startsWith('A') ? 'B' : 'A') + pieces[2].slice(1)
    expect(decodeRecommendationCursor(pieces.join('.'), 'viewer')).toBeNull()
    expect(decodeRecommendationCursor('r1.' + 'a'.repeat(7000), 'viewer')).toBeNull()
  })

  it('supports anonymous snapshots, rejects repeated IDs and bounded-window overflow', () => {
    const token = encodeRecommendationCursor(state, null)
    expect(decodeRecommendationCursor(token, null)).toEqual(state)
    expect(decodeRecommendationCursor(token, 'viewer')).toBeNull()
    expect(() => encodeRecommendationCursor({ ...state, remaining: ['p2', 'p2'] }, null)).toThrow()
    expect(() => encodeRecommendationCursor({ ...state, remaining: Array.from({length: 51}, (_,i)=> 'post'+i) }, null)).toThrow()
  })
})
