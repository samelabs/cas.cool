/** Only same-site page destinations are returned after authentication. */
export function authReturnPath(value: string | null): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return null
  try {
    const base = 'https://return.invalid'
    const url = new URL(value, base)
    if (url.origin !== base) return null
    if (['login', 'register', 'api', 'mcp', '_next'].includes(url.pathname.split('/')[1])) return null
    return url.pathname + url.search + url.hash
  } catch {
    return null
  }
}

export function authSwitchHref(path: '/login' | '/register', next: string | null): string {
  return next ? path + '?' + new URLSearchParams({ next }).toString() : path
}
