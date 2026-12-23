import { describe, expect, it } from 'vitest'
import { createBrowseMemory } from './BrowseStateProvider'

const list = (n: number) => `/api/posts?tab=latest&author=user-${n}`

describe('identity browse-memory lifetime', () => {
  it('evicts an inactive list as one unit while retaining the active list and unrelated SWR state', () => {
    const { cache, scrollStore } = createBrowseMemory(2)
    const first = list(1)
    cache.set(first, { data: 'first page' })
    cache.set(`${first}&cursor=next`, { data: 'second page' })
    cache.set(`$inf$${first}`, { data: ['first page', 'second page'], size: 2 })
    cache.set('/api/notifications', { data: 'unrelated' })

    scrollStore.open(first)
    scrollStore.save(first, 6000)
    scrollStore.close(first)
    for (const n of [2, 3]) {
      scrollStore.open(list(n))
      cache.set(list(n), { data: `user-${n}` })
      scrollStore.close(list(n))
    }

    expect(cache.has(first)).toBe(false)
    expect(cache.has(`${first}&cursor=next`)).toBe(false)
    expect(cache.has(`$inf$${first}`)).toBe(false)
    expect(scrollStore.take(first)).toBeNull()
    expect(cache.has(list(2))).toBe(true)
    expect(cache.has(list(3))).toBe(true)
    expect(cache.has('/api/notifications')).toBe(true)
  })

  it('evicts all pages and scroll for a home tab without evicting Explore', () => {
    const { cache, scrollStore } = createBrowseMemory(1)
    const home = '/api/posts?tab=foryou&take=20'
    const explore = '/api/posts?tab=foryou&take=10'
    for (const key of [home, explore]) {
      scrollStore.open(key)
      cache.set(key, { data: 'first' })
      cache.set(`${key}&cursor=next`, { data: 'second' })
      cache.set(`$inf$${key}`, { data: ['first', 'second'] })
      scrollStore.save(key, 700)
      scrollStore.close(key)
    }
    expect(cache.has(home)).toBe(false)
    expect(cache.has(`${home}&cursor=next`)).toBe(false)
    expect(cache.has(`$inf$${home}`)).toBe(false)
    expect(scrollStore.take(home)).toBeNull()
    expect(cache.has(explore)).toBe(true)
    expect(cache.has(`${explore}&cursor=next`)).toBe(true)
    expect(scrollStore.take(explore)).toBe(700)
  })

  it('refreshes recency on revisit and never evicts a still-mounted list', () => {
    const { cache, scrollStore } = createBrowseMemory(2)
    const first = list(1)
    const second = list(2)
    const third = list(3)
    for (const key of [first, second]) {
      scrollStore.open(key)
      cache.set(key, { data: key })
      scrollStore.close(key)
    }

    scrollStore.open(first)
    scrollStore.open(first) // two consumers may share the same list key
    scrollStore.close(first)
    scrollStore.open(third)
    cache.set(third, { data: third })
    scrollStore.close(third)
    expect(cache.has(first)).toBe(true)
    expect(cache.has(second)).toBe(true)

    scrollStore.close(first)
    expect(cache.has(second)).toBe(false)
    expect(cache.has(first)).toBe(true)
    expect(cache.has(third)).toBe(true)
  })

  it('keeps cache entries bounded across many distinct profile and CAS lists', () => {
    const { cache, scrollStore } = createBrowseMemory(5)
    for (let n = 0; n < 30; n++) {
      const key = n % 2 === 0
        ? `/api/posts?tab=latest&author=user-${n}`
        : `/api/posts?tab=latest&cas=67-56-${n}`
      scrollStore.open(key)
      cache.set(key, { data: n })
      cache.set(`${key}&cursor=next`, { data: n + 1 })
      cache.set(`$inf$${key}`, { data: [n, n + 1], size: 2 })
      scrollStore.save(key, n * 100)
      scrollStore.close(key)
      expect(cache.size).toBeLessThanOrEqual(15)
    }
    expect(cache.size).toBe(15)
  })
})
