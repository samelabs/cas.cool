'use client'

import { TimelineNavLink } from './TimelineNavLink'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { cn } from '@/lib/cn'
import { BellIcon, SearchIcon, HomeIcon, MailIcon, PlusIcon } from '@/components/icons'
import { useBadges } from '@/components/BadgeProvider'
import { useCurrentUser } from '@/components/Providers'
import { t } from '@/lib/i18n'
import { getScrollY, onScroll } from '@/lib/scroll-context'
import { postUrl } from '@/lib/shortCode'
import type { SafePost } from '@/lib/types'
import { MobileComposeDialog } from './MobileComposeDialog'

const COMPOSE_HISTORY = 'casMobileCompose'
const COMPOSE_EVENT = 'cas-mobile-compose'
function subscribeCompose(listener: () => void) {
  window.addEventListener('popstate', listener)
  window.addEventListener(COMPOSE_EVENT, listener)
  return () => {
    window.removeEventListener('popstate', listener)
    window.removeEventListener(COMPOSE_EVENT, listener)
  }
}
function historyHasComposer() {
  return window.history.state?.[COMPOSE_HISTORY] === window.location.pathname + window.location.search
}

/** Hide chrome in the direction of deliberate feed scrolling, not small
 * layout shifts. The fixed composer stays reachable when nav is hidden. */
function useHideOnFeedScroll(enabled: boolean, routeKey: string) {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    let previous = getScrollY()
    let travel = 0
    const reset = () => { previous = getScrollY(); travel = 0; setHidden(false) }
    reset()
    if (!enabled) return
    return onScroll(() => {
      const next = getScrollY()
      const delta = next - previous
      previous = next
      if (next <= 16) { travel = 0; setHidden(false); return }
      if (Math.abs(delta) < 1) return
      travel = Math.sign(delta) === Math.sign(travel) ? travel + delta : delta
      if (travel > 24) { setHidden(true); travel = 0 }
      if (travel < -16) { setHidden(false); travel = 0 }
    })
  }, [enabled, routeKey])
  return enabled && hidden
}

type ComposerProps = {
  hidden: boolean
  timelinePosted: React.RefObject<((post: SafePost) => void) | null>
}

/** Only the Explore FAB depends on a query. Keep the bottom navigation
 * in the static shell, including on pages that never render a composer. */
function ExploreComposer(props: ComposerProps) {
  const params = useSearchParams()
  return params.get('q')?.trim() ? null : <MobileComposer {...props} pathname="/explore" />
}

export function MobileNav({ timelinePosted }: Pick<ComposerProps, 'timelinePosted'>) {
  const pathname = usePathname()
  const { notificationCount, messageCount } = useBadges()
  const hidden = useHideOnFeedScroll(pathname === '/' || pathname === '/explore', pathname)
  const isActive = (href: string) => href === '/' ? pathname === '/' : pathname.startsWith(href)

  if (pathname === '/compose') return null
  return (
    <>
      <nav aria-label={t.nav.mobileNavigation} inert={hidden} className={cn('mobile-bottom-nav glass-capsule md:hidden transition-[translate,opacity] duration-200 motion-reduce:transition-none',
        hidden && 'translate-y-[calc(100%+2rem+env(safe-area-inset-bottom))] opacity-0 pointer-events-none')}>
        <NavIcon href="/" label={t.nav.home} active={isActive('/')} Icon={HomeIcon} />
        <NavIcon href="/explore" label={t.nav.explore} active={isActive('/explore') || isActive('/search')} Icon={SearchIcon} />
        <NavIcon href="/notifications" label={t.nav.notifications} active={isActive('/notifications')} Icon={BellIcon} badge={notificationCount} />
        <NavIcon href="/messages" label={t.nav.messages} active={isActive('/messages')} Icon={MailIcon} badge={messageCount} />
      </nav>
      {pathname === '/' && <MobileComposer hidden={hidden} timelinePosted={timelinePosted} pathname="/" />}
      {pathname === '/explore' && (
        <Suspense fallback={null}>
          <ExploreComposer hidden={hidden} timelinePosted={timelinePosted} />
        </Suspense>
      )}
    </>
  )
}

function MobileComposer({ hidden, timelinePosted, pathname }: ComposerProps & { pathname: string }) {
  const router = useRouter()
  const me = useCurrentUser()
  const trigger = useRef<HTMLButtonElement>(null)
  const pendingPost = useRef<SafePost | null>(null)
  const dismissing = useRef(false)
  const overlayHistory = useSyncExternalStore(subscribeCompose, historyHasComposer, () => false)
  const open = Boolean(overlayHistory && me?.status === 'active')

  const dismiss = useCallback(() => {
    if (!historyHasComposer() || dismissing.current) return
    dismissing.current = true
    window.history.back()
  }, [])
  const show = () => {
    if (!me) { router.push('/login?next=%2Fcompose'); return }
    if (me.status !== 'active' || historyHasComposer()) return
    dismissing.current = false
    // Keep Next's history state and URL intact; the added browser entry owns
    // only the dialog. Back closes it, Forward reopens a fresh editor.
    window.history.pushState({ ...window.history.state, [COMPOSE_HISTORY]: window.location.pathname + window.location.search }, '', window.location.href)
    window.dispatchEvent(new Event(COMPOSE_EVENT))
  }
  useEffect(() => {
    if (!open) { dismissing.current = false; return }
    const media = window.matchMedia('(min-width: 768px)')
    const onResize = () => { if (media.matches) dismiss() }
    onResize()
    media.addEventListener('change', onResize)
    return () => media.removeEventListener('change', onResize)
  }, [open, dismiss])

  // Closing first allows the dialog's cleanup to restore scroll and focus;
  // a successful home post then takes the existing timeline prepend path.
  useEffect(() => {
    if (open || !pendingPost.current) return
    const post = pendingPost.current
    pendingPost.current = null
    if (pathname === '/' && timelinePosted.current) timelinePosted.current(post)
    else router.push(postUrl(post))
  }, [open, pathname, router, timelinePosted])

  return (
    <>
      {(!me || me.status === 'active') && (
        <button type="button" ref={trigger} aria-label={t.nav.newPost} aria-haspopup={me ? 'dialog' : undefined} onClick={show}
          className={cn('fixed right-4 z-[var(--z-nav)] grid h-14 w-14 place-items-center rounded-full bg-brand-ink text-white shadow-lg shadow-brand/30 transition-[bottom] duration-200 motion-reduce:transition-none md:hidden',
            hidden ? 'bottom-[calc(env(safe-area-inset-bottom)+1rem)]' : 'bottom-[calc(env(safe-area-inset-bottom)+5.75rem)]')}>
          <PlusIcon className="h-7 w-7" />
        </button>
      )}
      {open && <MobileComposeDialog trigger={trigger} onCancel={dismiss} onPosted={(post) => {
        if (!historyHasComposer()) return
        pendingPost.current = post
        dismiss()
      }} />}
    </>
  )
}

function NavIcon({ href, label, active, Icon, badge = 0 }: {
  href: string; label: string; active: boolean; Icon: (props: { className?: string }) => React.ReactNode; badge?: number
}) {
  return (
    <TimelineNavLink href={href} aria-label={label} aria-current={active ? 'page' : undefined}
      className="relative flex h-14 min-w-0 flex-1 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:-outline-offset-2">
      <span className="relative">
        <Icon className={cn('h-6 w-6 transition-colors', active ? 'text-brand-ink' : 'text-ink')} />
        {badge > 0 && <span className="absolute -right-1.5 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-ink px-1 text-xs font-bold text-white ring-2 ring-surface">{badge > 99 ? '99+' : badge}</span>}
      </span>
      {active && <span aria-hidden="true" className="absolute bottom-1 h-1 w-4 rounded-full bg-brand-ink" />}
    </TimelineNavLink>
  )
}

export default MobileNav
