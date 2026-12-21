import { describe, expect, it } from 'vitest'
import { nativePublicPrevious, observedPublicPrevious, publicBrowseHref } from './public-history'

const origin = 'https://example.test'

describe('public browsing return', () => {
  it('preserves query and fragment, while excluding other origins and private routes', () => {
    expect(publicBrowseHref('/explore?q=64-17-5&tab=latest#results', origin)).toBe('/explore?q=64-17-5&tab=latest#results')
    expect(publicBrowseHref('/u/user', origin)).toBe('/u/user')
    expect(publicBrowseHref('/cas/64-17-5', origin)).toBe('/cas/64-17-5')
    expect(publicBrowseHref('https://external.test/p/a', origin)).toBeNull()
    expect(publicBrowseHref('/login?next=/p/a', origin)).toBeNull()
    expect(publicBrowseHref('/admin/users', origin)).toBeNull()
    expect(publicBrowseHref('/p/a/edit', origin)).toBeNull()
  })
  it('uses only the immediate same-origin public native history entry', () => {
    const entries = () => [
      { index: 0, url: origin + '/explore?q=acetone' },
      { index: 1, url: origin + '/p/abcd' },
    ]
    expect(nativePublicPrevious({ currentEntry: { index: 1 }, entries }, origin)).toBe('/explore?q=acetone')
    expect(nativePublicPrevious({ currentEntry: { index: 0 }, entries }, origin)).toBeNull()
    expect(nativePublicPrevious({ currentEntry: { index: 1 }, entries: () => [{ index: 0, url: null }] }, origin)).toBeNull()
  })
  it('fallback requires an observed same-document push and refuses replace/traversal', () => {
    const previous = { href: '/explore?q=acetone', length: 2 }
    expect(observedPublicPrevious(previous, { href: '/p/a', length: 3 }, origin)).toBe(previous.href)
    expect(observedPublicPrevious(previous, { href: '/p/a', length: 2 }, origin)).toBeNull()
    expect(observedPublicPrevious(null, { href: '/p/a', length: 3 }, origin)).toBeNull()
    expect(observedPublicPrevious({ href: '/login', length: 2 }, { href: '/p/a', length: 3 }, origin)).toBeNull()
  })
})
