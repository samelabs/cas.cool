'use client'

import Link from 'next/link'
import { useSyncExternalStore, type MouseEvent, type ReactNode } from 'react'
import { useBrowseReturn } from '@/components/posts/BrowseStateProvider'
import { nativePublicPrevious } from '@/lib/public-history'
import { t } from '@/lib/i18n'

type HistoryNavigator = Parameters<typeof nativePublicPrevious>[0]
const subscribe = () => () => {}
const serverSnapshot = () => null

export default function PublicBackLink({ children, className }: { children: ReactNode; className: string }) {
  const observed = useBrowseReturn()

  function resolvePrevious() {
    const navigator = (window as Window & { navigation?: HistoryNavigator }).navigation
    const current = window.location.pathname + window.location.search + window.location.hash
    // Where supported, inspect the actual previous history entry rather than
    // inferring it from the last rendered page or a document referrer.
    const href = navigator
      ? nativePublicPrevious(navigator, window.location.origin)
      : observed?.current === current ? observed.previous : null
    return href !== current ? href : null
  }

  // The identity-owned route observer re-renders consumers on navigation.
  // useSyncExternalStore supplies a deterministic SSR fallback without a
  // mount-time state effect or another global navigation subscription.
  const previous = useSyncExternalStore(subscribe, resolvePrevious, serverSnapshot)

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey ||
        event.ctrlKey || event.shiftKey || event.altKey) return
    if (!resolvePrevious()) return
    event.preventDefault()
    window.history.back()
  }

  return (
    <Link href={previous ?? '/'} prefetch={false} onClick={handleClick} aria-label={t.common.back} className={className}>
      {children}
    </Link>
  )
}
