'use client'

import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import type { SafePost } from '@/lib/types'

// Keep the native modal shell immediate, without pulling the complete
// editor into every route that renders the common navigation.
const ComposeBox = lazy(() => import('@/components/posts/ComposeBox').then(({ ComposeBox }) => ({ default: ComposeBox })))

export function MobileComposeDialog({ onCancel, onPosted, trigger }: {
  onCancel: () => void
  onPosted: (post: SafePost) => void
  trigger: React.RefObject<HTMLElement | null>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const el = dialog.current
    if (!el) return
    const triggerEl = trigger.current
    const feed = document.getElementById('feed-scroller')
    const previousOverflow = feed?.style.overflowY ?? ''
    const previousY = feed?.scrollTop ?? 0
    // Native modal top layer makes the entire app shell inert, including
    // nav, links, pointer interaction and keyboard. Lock its scroll surface
    // too, retaining the exact position for cancel/back.
    if (feed) feed.style.overflowY = 'hidden'
    el.showModal()
    el.querySelector('textarea')?.focus({ preventScroll: true })
    const viewport = window.visualViewport
    const updateViewport = () => {
      if (!viewport) return
      el.style.height = `${viewport.height}px`
      el.style.top = `${viewport.offsetTop}px`
    }
    updateViewport()
    viewport?.addEventListener('resize', updateViewport)
    viewport?.addEventListener('scroll', updateViewport)
    return () => {
      viewport?.removeEventListener('resize', updateViewport)
      viewport?.removeEventListener('scroll', updateViewport)
      if (el.open) el.close()
      if (feed) {
        feed.style.overflowY = previousOverflow
        feed.scrollTop = previousY
      }
      triggerEl?.focus({ preventScroll: true })
    }
  }, [trigger])

  return (
    <dialog ref={dialog} aria-labelledby="mobile-compose-title" aria-modal="true"
      className="fixed inset-0 m-0 h-[100dvh] max-h-none w-full max-w-none overflow-hidden border-0 bg-surface p-0 text-ink animate-[fadeIn_160ms_ease-out] outline-none"
      onCancel={(event) => { event.preventDefault(); if (!submitting) onCancel() }}>
      <Suspense fallback={(
        <div>
          <header className="flex items-center border-b border-line px-4 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)]">
            <button type="button" onClick={onCancel} className="min-h-11 rounded-full px-3 -ml-2 font-semibold text-ink-muted transition-[background-color,color,transform] duration-150 hover:bg-surface-hover hover:text-ink active:scale-95">{t.common.cancel}</button>
            <h2 id="mobile-compose-title" className="sr-only">{t.compose.newPost}</h2>
          </header>
          <p role="status" className="px-4 py-6 text-center text-ink-muted">{t.common.loadingEllipsis}</p>
        </div>
      )}>
        <ComposeBox autoFocus onCancel={onCancel} onPosted={onPosted} onSubmittingChange={setSubmitting} />
      </Suspense>
    </dialog>
  )
}
