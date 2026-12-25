'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { TimelineNavLink } from './TimelineNavLink'
import { usePathname } from 'next/navigation'
import { Avatar } from '@/components/ui/Avatar'
import { useAuth } from '@/components/Providers'
import { useBadges } from '@/components/BadgeProvider'
import { cn } from '@/lib/cn'
import {
  FlaskIcon,
  HomeIcon,
  SearchIcon,
  BellIcon,
  MailIcon,
  BookmarkIcon,
  UserIcon,
  SettingsIcon,
  ShieldIcon,
  BadgeCheckIcon,
  LogoutIcon,
  XIcon,
} from '@/components/icons'
import type { SafeUser } from '@/lib/types'
import { t } from '@/lib/i18n'
import { BrandWordmark } from '@/components/layout/BrandWordmark'

export interface MobileMenuDrawerProps {
  currentUser: SafeUser
}

const CLOSE_MS = 200
const SWIPE_CLOSE_PX = 64

export function MobileMenuDrawer({
  currentUser,
}: MobileMenuDrawerProps) {
  const [open, setOpen] = useState(false)
  const [entered, setEntered] = useState(false)
  const [dragX, setDragX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const swipeStart = useRef<{ x: number; y: number; locked: 'x' | 'y' | null } | null>(null)
  const pathname = usePathname()
  const { logout } = useAuth()
  const { notificationCount, messageCount } = useBadges()

  const requestClose = useCallback(() => {
    if (!open) return
    setDragging(false)
    setDragX(0)
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      setEntered(false)
      setOpen(false)
      return
    }
    setEntered(false)
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null
      setOpen(false)
    }, CLOSE_MS)
  }, [open])

  const openDrawer = useCallback(() => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
    setDragX(0)
    setDragging(false)
    setOpen(true)
  }, [])

  // Close immediately on route change — React pattern for adjusting state during render
  const [prevPath, setPrevPath] = useState(pathname)
  if (prevPath !== pathname) {
    setPrevPath(pathname)
    setEntered(false)
    setOpen(false)
  }

  useEffect(() => {
    return () => {
      if (closeTimer.current) clearTimeout(closeTimer.current)
    }
  }, [])

  // Modal navigation shares the composer's native top-layer behavior:
  // keyboard and pointer focus cannot leak into the underlying timeline.
  // Focus lands on the dialog container itself (tabIndex={-1}) rather than
  // the close button so touch/click opens never paint a focus ring on "×",
  // while keyboard Tab still starts cleanly inside the modal.
  useEffect(() => {
    const el = dialog.current
    if (!open || !el) return
    const triggerEl = trigger.current
    const feed = document.getElementById('feed-scroller')
    const previousBodyOverflow = document.body.style.overflow
    const previousFeedOverflow = feed?.style.overflowY ?? ''
    document.body.style.overflow = 'hidden'
    if (feed) feed.style.overflowY = 'hidden'
    el.showModal()
    el.focus({ preventScroll: true })
    const raf = requestAnimationFrame(() => setEntered(true))
    const desktop = window.matchMedia('(min-width: 768px)')
    const onResize = () => { if (desktop.matches) setOpen(false) }
    onResize()
    desktop.addEventListener('change', onResize)
    return () => {
      cancelAnimationFrame(raf)
      desktop.removeEventListener('change', onResize)
      if (el.open) el.close()
      document.body.style.overflow = previousBodyOverflow
      if (feed) feed.style.overflowY = previousFeedOverflow
      if (triggerEl?.isConnected) triggerEl.focus({ preventScroll: true })
    }
  }, [open])

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return
    swipeStart.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      locked: null,
    }
  }

  const onTouchMove = (e: React.TouchEvent) => {
    const s = swipeStart.current
    if (!s || e.touches.length !== 1) return
    const dx = e.touches[0].clientX - s.x
    const dy = e.touches[0].clientY - s.y
    if (!s.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      s.locked = Math.abs(dx) > Math.abs(dy) && dx < 0 ? 'x' : 'y'
    }
    if (s.locked !== 'x') return
    setDragging(true)
    setDragX(Math.min(0, dx))
  }

  const onTouchEnd = () => {
    const s = swipeStart.current
    swipeStart.current = null
    if (!s || s.locked !== 'x') return
    if (dragX <= -SWIPE_CLOSE_PX) {
      requestClose()
    } else {
      setDragging(false)
      setDragX(0)
    }
  }

  const items = [
    { label: t.nav.home, href: '/', Icon: HomeIcon, badge: 0 },
    { label: t.nav.explore, href: '/explore', Icon: SearchIcon, badge: 0 },
    { label: t.nav.notifications, href: '/notifications', Icon: BellIcon, badge: notificationCount },
    { label: t.nav.messages, href: '/messages', Icon: MailIcon, badge: messageCount },
    { label: t.nav.bookmarks, href: '/bookmarks', Icon: BookmarkIcon, badge: 0 },
    { label: t.nav.profile, href: `/u/${currentUser.username}`, Icon: UserIcon, badge: 0 },
    { label: t.nav.settings, href: '/settings', Icon: SettingsIcon, badge: 0 },
    { label: t.nav.verify, href: '/verify', Icon: BadgeCheckIcon, badge: 0 },
    ...(currentUser.role === 'admin'
      ? [{ label: t.nav.admin, href: '/admin', Icon: ShieldIcon, badge: 0 }]
      : []),
  ]

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname.startsWith(href)

  const panelTransform = dragging
    ? `translate3d(${dragX}px, 0, 0)`
    : entered
      ? 'translate3d(0, 0, 0)'
      : 'translate3d(-100%, 0, 0)'

  return (
    <>
      {/* Avatar trigger */}
      <button
        type="button"
        ref={trigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openDrawer}
        aria-label={t.nav.openMenu}
        className="flex items-center rounded-full transition-transform duration-150 active:scale-95"
      >
        <Avatar
          src={currentUser.avatar}
          name={currentUser.displayName || currentUser.username}
          username={currentUser.username}
          size="sm"
        />
      </button>

      {/* Overlay + drawer.
       * Portal to body: the in-page header carries backdrop-blur-md, which
       * makes it the containing block for fixed descendants — anchoring the
       * overlay to the 53px header instead of the viewport (drawer collapsed).
       * Rendering at body level keeps `fixed inset-0` viewport-anchored. */}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <dialog ref={dialog} tabIndex={-1} aria-label={t.nav.mobileNavigation} aria-modal="true"
            className="fixed inset-0 m-0 h-[100dvh] max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-ink outline-none md:hidden backdrop:bg-transparent"
            onCancel={(event) => { event.preventDefault(); requestClose() }}
            onKeyDown={(event) => {
              // Mobile WebKit may skip links under its default keyboard
              // navigation preference. The explicit menu tab order is
              // limited to this modal, not browser or app shortcuts.
              if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return
              const focusables = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]'))
                .filter((item) => item.tabIndex >= 0 && item.getClientRects().length > 0)
              if (!focusables.length) return
              const index = focusables.findIndex((item) => item === document.activeElement)
              const next = index < 0
                ? (event.shiftKey ? focusables.length - 1 : 0)
                : (index + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length
              event.preventDefault()
              focusables[next].focus()
            }}>
          {/* Backdrop — click to close */}
          <div
            className={cn(
              'absolute inset-0 bg-black/45 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none',
              entered ? 'opacity-100' : 'opacity-0',
            )}
            onClick={requestClose}
          />

          {/* Slide-in panel from left */}
          <nav
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onTouchCancel={onTouchEnd}
            style={{
              transform: panelTransform,
              transition: dragging
                ? 'none'
                : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className="absolute inset-y-0 left-0 flex w-[300px] max-w-[85vw] flex-col bg-surface shadow-2xl will-change-transform motion-reduce:transition-none"
          >
            {/* Header with logo + close button */}
            <div className="flex items-center justify-between px-5 pb-3 pt-[calc(env(safe-area-inset-top)+1rem)]">
              <div className="flex items-center gap-2">
                <FlaskIcon className="h-7 w-7 text-brand" />
                <span className="text-lg font-extrabold tracking-tight text-brand">
                  <BrandWordmark />
                </span>
              </div>
              <button
                type="button"
                onClick={requestClose}
                aria-label={t.nav.closeMenu}
                className="flex h-10 w-10 -mr-1.5 items-center justify-center rounded-full text-ink-muted transition-[background-color,color,transform] duration-150 hover:bg-surface-hover hover:text-ink active:scale-90"
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            {/* User info */}
            <Link
              prefetch={false}
              href={`/u/${currentUser.username}`}
              className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-hover active:bg-surface-active/60"
            >
              <Avatar
                src={currentUser.avatar}
                name={currentUser.displayName || currentUser.username}
                username={currentUser.username}
                size="md"
              />
              <div className="min-w-0 leading-tight">
                <div className="truncate text-base font-bold text-ink">
                  {currentUser.displayName || currentUser.username}
                </div>
                <div className="truncate text-sm text-ink-faint">
                  @{currentUser.username}
                </div>
              </div>
            </Link>

            {/* Divider */}
            <div className="mx-5 my-1 border-t border-line" />

            {/* Nav items */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-2">
              {items.map((item) => {
                const active = isActive(item.href)
                const { Icon } = item
                return (
                  <TimelineNavLink
                    key={item.label}
                    href={item.href}
                    onClick={(event) => {
                      if (active && item.href === '/' && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) requestClose()
                    }}
                    className={cn(
                      'flex items-center gap-4 rounded-xl px-3 py-3 text-base transition-colors active:bg-surface-active/60',
                      active
                        ? 'bg-brand-tint/60 font-bold text-ink'
                        : 'font-medium text-ink-muted hover:bg-surface-hover hover:text-ink',
                    )}
                  >
                    <span className="relative">
                      <Icon className={cn('h-[22px] w-[22px]', active ? 'text-brand' : 'text-ink-muted')} />
                      {item.badge > 0 && (
                        <span className="absolute -right-1.5 -top-1 flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-brand px-1 text-xs font-bold text-white ring-2 ring-surface">
                          {item.badge > 99 ? '99+' : item.badge}
                        </span>
                      )}
                    </span>
                    {item.label}
                  </TimelineNavLink>
                )
              })}
            </div>

            {/* Logout — extra bottom padding clears the floating MobileNav capsule
                (0.75rem offset + 4rem capsule + 1rem breathing room) */}
            <div className="border-t border-line px-3 pb-[calc(env(safe-area-inset-bottom)+5.75rem)] pt-3">
              <button
                type="button"
                onClick={() => void logout()}
                className="flex w-full items-center gap-4 rounded-xl px-3 py-3 text-base font-medium text-ink-faint transition-colors hover:bg-danger-tint hover:text-danger active:bg-danger-tint"
              >
                <LogoutIcon className="h-[22px] w-[22px]" />
                {t.nav.logOut}
              </button>
            </div>
          </nav>
          </dialog>,
          document.body
        )}
    </>
  )
}

export default MobileMenuDrawer
