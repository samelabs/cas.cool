'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { Avatar } from '@/components/ui/Avatar'
import { ReplyEditor, type ReplyEditorProps } from '@/components/posts/ReplyEditor'

/**
 * Floating reply bar shown above the mobile bottom nav.
 *
 * Collapsed state: avatar + single-line placeholder.
 * Expanded state: full textarea + submit.
 *
 * Layout notes:
 * - The outer wrapper is fixed full-width purely for anchoring; the visible
 *   capsule and expanded editor use the content column minus its side gutters.
 * - The textarea uses a 16px font so iOS Safari does not auto-zoom on focus.
 * - When expanded we track the soft keyboard via the VisualViewport API.
 *   State updates are throttled through requestAnimationFrame so the bar
 *   doesn't jitter frame-by-frame during the keyboard's ~300ms open animation.
 */
export default function MobileReplyBar({ target, author, composer }: Omit<ReplyEditorProps, 'onClose'>) {
  const [expanded, setExpanded] = useState(false)
  const prompt = composer.content.trim() ? t.messages.resumeReply(target) : t.messages.replyTo(target)
  const editorId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  // Top edge of the bar in layout-viewport px while the keyboard is open
  // (null = keyboard closed, bar stays in its default slot).
  const [anchorTopPx, setAnchorTopPx] = useState<number | null>(null)
  const [availableHeight, setAvailableHeight] = useState<number | null>(null)

  // Lift the bar onto the soft keyboard. One standard geometric truth, no
  // browser-model branching: visualViewport.offsetTop + height IS where the
  // keyboard begins — identical semantics in every browser and PWA.
  // The bar is TOP-anchored in pure px (top = keyboard top − bar height,
  // re-measured every update). Never compose two independently animated
  // terms (e.g. bottom: calc(100dvh - Xpx)): dvh is interpolated on the
  // compositor timeline while X updates on the JS/rAF timeline — the
  // per-frame mismatch between them is visible as jitter while the keyboard
  // animates open. A single JS-driven term cannot beat against itself.
  // Keyboard presence is detected ONLY from the visual viewport shrinking
  // during an expanded session (threshold: drift like URL-bar show/hide is
  // ~80px, real keyboards are ~200px+). window.innerHeight is deliberately
  // never used — on iOS PWAs it moves together with the keyboard and turns
  // any formula built on it into a constant zero.
  // rAF-throttled: the resize event fires dozens of times during the
  // keyboard-open animation.
  const KEYBOARD_MIN = 120
  const maxVhRef = useRef(0)
  const barRef = useRef<HTMLDivElement>(null)
  const [barHeight, setBarHeight] = useState(64)

  // Single anchor computation — used by BOTH the viewport event loop (rAF-
  // throttled) and the bar's own ResizeObserver. Bar-height changes (textarea
  // growing to multiple lines) fire NO viewport event; without re-anchoring,
  // the stale top lets the keyboard swallow the grown part of the bar.
  const applyAnchor = useCallback(() => {
    const vv = window.visualViewport
    if (!vv) return
    maxVhRef.current = Math.max(maxVhRef.current, vv.height)
    if (maxVhRef.current - vv.height > KEYBOARD_MIN) {
      const keyboardTop = vv.offsetTop + vv.height
      const barH = barRef.current?.offsetHeight ?? 0
      setAvailableHeight(Math.max(0, Math.floor(vv.height - 16)))
      setAnchorTopPx(Math.round(Math.max(vv.offsetTop + 8, keyboardTop - barH - 8)))
    } else {
      setAnchorTopPx(null)
      setAvailableHeight(null)
    }
  }, [])

  useEffect(() => {
    if (!expanded) return
    const vv = window.visualViewport
    if (!vv) return

    let rafId = 0
    const update = () => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(applyAnchor)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      cancelAnimationFrame(rafId)
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [expanded, applyAnchor])

  // Re-anchor when the bar itself resizes (multi-line input growth).
  useEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const measure = () => {
      if (bar.offsetHeight > 0) setBarHeight(bar.offsetHeight)
      if (expanded) applyAnchor()
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(bar)
    return () => ro.disconnect()
  }, [expanded, applyAnchor])

  const keyboardOn = expanded && anchorTopPx != null

  // Hide the mobile bottom nav while the keyboard is open so it can never
  // float above the keyboard.
  useEffect(() => {
    if (keyboardOn) {
      document.body.dataset.replyBarOpen = 'true'
    } else {
      delete document.body.dataset.replyBarOpen
    }
    return () => { delete document.body.dataset.replyBarOpen }
  }, [keyboardOn])

  const openBar = () => {
    // Capture the viewport before focusing; listening only after the
    // keyboard opens can accidentally use the reduced height as baseline.
    maxVhRef.current = window.visualViewport?.height ?? 0
    flushSync(() => setExpanded(true))
    barRef.current?.querySelector('textarea')?.focus({ preventScroll: true })
  }

  const closeBar = () => {
    setExpanded(false)
    setAnchorTopPx(null)
    setAvailableHeight(null)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }

  return (
    <>
    <div aria-hidden className="md:hidden" style={{ height: barHeight + 8 }} />
    <div
      ref={barRef}
      className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+5.25rem)] z-[var(--z-reply-bar)] md:hidden"
      style={anchorTopPx != null ? { top: `${anchorTopPx}px`, bottom: 'auto' } : undefined}
    >
      <button
        ref={trigger}
        type="button"
        onClick={openBar}
        hidden={expanded}
        aria-label={prompt}
        aria-expanded={expanded}
        aria-controls={editorId}
        className={cn(
          'glass-surface mx-auto min-h-12 w-[calc(100%_-_2rem)] max-w-[568px] items-center gap-3 rounded-full px-3 py-2 text-left transition-transform duration-150 active:scale-[0.99]',
          expanded ? 'hidden' : 'flex',
        )}
      >
        <Avatar src={author.avatar} name={author.displayName || author.username} username={author.username} size="sm" />
        <span className="min-w-0 flex-1 truncate py-1 text-base text-ink-muted">
          {prompt}
        </span>
      </button>
      <div id={editorId} hidden={!expanded} className="glass-surface mx-auto w-[calc(100%_-_2rem)] max-w-[568px] overflow-y-auto overscroll-contain rounded-3xl p-3 animate-[modalIn_160ms_ease-out]"
        style={availableHeight != null ? { maxHeight: availableHeight } : undefined}>
        {expanded && <ReplyEditor target={target} author={author} composer={composer} onClose={closeBar} />}
      </div>
    </div>
    </>
  )
}
