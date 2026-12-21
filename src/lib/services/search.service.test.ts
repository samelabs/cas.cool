import { beforeEach, describe, expect, it, vi } from 'vitest'

const fixtures = vi.hoisted(() => ({
  people: vi.fn(),
  chemicals: vi.fn(),
  follow: vi.fn(),
  main: vi.fn(),
}))
vi.mock('@/lib/db', () => ({
  prisma: {
    user: { findMany: fixtures.people },
    chemical: { findMany: fixtures.chemicals },
    follow: { findMany: fixtures.follow },
    $queryRawUnsafe: fixtures.main,
  },
}))
vi.mock('@/lib/serialize', () => ({
  userSelect: { id: true },
  serializeUsers: (users: unknown[]) => users,
  postInclude: vi.fn(),
  serializePost: vi.fn(),
}))
vi.mock('@/lib/chemistry/post-views', () => ({ attachPostChemicals: vi.fn() }))

import { getSearchSuggestions, searchPostsFirstPage } from './search.service'

beforeEach(() => {
  vi.resetAllMocks()
  fixtures.people.mockResolvedValue([{ id: 'person' }])
  fixtures.chemicals.mockResolvedValue([{ casNumber: '64-17-5' }])
  fixtures.follow.mockResolvedValue([{ followingId: 'person' }])
})

describe('search suggestion availability and bounded lookup', () => {
  it('does not query people for known non-eligible inputs', async () => {
    await getSearchSuggestions('se', 'viewer')
    const result = await getSearchSuggestions('64-17-5', 'viewer')
    expect(fixtures.people).not.toHaveBeenCalled()
    expect(fixtures.follow).not.toHaveBeenCalled()
    expect(result.chemicals).toEqual([{ casNumber: '64-17-5' }])
    expect(result.partial).toBe(false)
  })

  it('retains trustworthy people matches when chemicals are unavailable', async () => {
    fixtures.chemicals.mockRejectedValueOnce(new Error('test database fault'))
    const result = await getSearchSuggestions('ethanol', 'viewer')
    expect(result).toMatchObject({ partial: true, users: [{ id: 'person' }], followingIds: ['person'], chemicals: [] })
  })

  it('omits untrustworthy people results if the viewer follow projection fails', async () => {
    fixtures.follow.mockRejectedValueOnce(new Error('test database fault'))
    const result = await getSearchSuggestions('ethanol', 'viewer')
    expect(result).toMatchObject({ partial: true, users: [], followingIds: [], chemicals: [{ casNumber: '64-17-5' }] })
  })

  it('retains chemistry results if people fail and does not try to project relationships', async () => {
    fixtures.people.mockRejectedValueOnce(new Error('test database fault'))
    const result = await getSearchSuggestions('ethanol', 'viewer')
    expect(result).toMatchObject({ partial: true, users: [], chemicals: [{ casNumber: '64-17-5' }] })
    expect(fixtures.follow).not.toHaveBeenCalled()
  })

  it('never converts primary post-search failure into successful empty results', async () => {
    fixtures.main.mockRejectedValueOnce(new Error('primary query failed'))
    await expect(searchPostsFirstPage('ethanol', 'viewer')).rejects.toThrow('primary query failed')
  })
})
