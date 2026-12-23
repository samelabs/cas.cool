'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ComponentProps } from 'react'
import { useHomeRefresh } from './TimelineActionsContext'

/** Home is a real link from other pages and refreshes the visible timeline
 * when activated again. Next's onNavigate preserves native modified
 * clicks, new tabs and keyboard activation. Explore alone can prefetch
 * its loading shell; no other dynamic route is prefetched here. */
export function TimelineNavLink({ href = '/', ...props }: Omit<ComponentProps<typeof Link>, 'href' | 'onNavigate' | 'prefetch'> & { href?: string }) {
  const pathname = usePathname()
  const refreshHome = useHomeRefresh()
  return (
    <Link {...props} href={href} prefetch={href === '/explore' ? null : false} onNavigate={(event) => {
      if (href === '/' && pathname === '/' && refreshHome?.()) event.preventDefault()
    }} />
  )
}
