import { describe, expect, it } from 'vitest'
import { authReturnPath, authSwitchHref } from './auth-return'

describe('auth return destination', () => {
  it('preserves normal site navigation and query during login and registration', () => {
    const path = '/compose?quote=qa-post'
    expect(authReturnPath(path)).toBe(path)
    const link = new URL(authSwitchHref('/register', path), 'https://example.invalid')
    expect(link.pathname).toBe('/register')
    expect(link.searchParams.get('next')).toBe(path)
  })

  it('uses the default destination for absent or non-page targets', () => {
    expect(authReturnPath(null)).toBeNull()
    expect(authReturnPath('/login')).toBeNull()
    expect(authReturnPath('/api/posts')).toBeNull()
    expect(authSwitchHref('/login', null)).toBe('/login')
  })
})
