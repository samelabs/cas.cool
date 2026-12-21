/** Public navigation may return only to a recognized same-origin browsing page. */
export function publicBrowseHref(raw: string | null | undefined, origin: string): string | null {
  if (!raw) return null
  try {
    const url = new URL(raw, origin)
    if (url.origin !== origin || url.username || url.password) return null
    if (url.pathname !== '/' && url.pathname !== '/explore' &&
      !/^\/(p|u|cas)\/[^/]+\/?$/.test(url.pathname)) return null
    return url.pathname + url.search + url.hash
  } catch {
    return null
  }
}

export interface BrowseVisit {
  href: string
  length: number
}

/** On browsers without Navigation API, a same-document push must be observable.
 * A replace, traversal or truncated forward stack cannot prove the previous entry.
 */
export function observedPublicPrevious(previous: BrowseVisit | null, current: BrowseVisit, origin: string) {
  if (!previous || current.href === previous.href || current.length !== previous.length + 1) return null
  return publicBrowseHref(previous.href, origin)
}

/** Feature detection, without relying on Next's private history.state shape. */
export function nativePublicPrevious(
  navigation: { currentEntry?: { index: number } | null; entries(): { index: number; url: string | null }[] } | undefined,
  origin: string,
): string | null {
  const index = navigation?.currentEntry?.index
  if (index === undefined || index < 1) return null
  const entries = navigation?.entries()
  return publicBrowseHref(entries?.find(entry => entry.index === index - 1)?.url, origin)
}
