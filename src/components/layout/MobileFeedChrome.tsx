'use client'

import { useCallback, useMemo, useRef, type ReactNode } from 'react'
import { MobileNav } from './MobileNav'
import { TimelineActionsContext } from './TimelineActionsContext'
import type { SafePost } from '@/lib/types'

/** Reuse the timeline's own insertion/refresh behavior from shell chrome. */
export function MobileFeedChrome({ children }: { children: ReactNode }) {
  const timelinePosted = useRef<((post: SafePost) => void) | null>(null)
  const timelineRefresh = useRef<(() => void) | null>(null)
  const registerPosted = useCallback((handler: (post: SafePost) => void) => {
    timelinePosted.current = handler
    return () => { if (timelinePosted.current === handler) timelinePosted.current = null }
  }, [])
  const registerRefresh = useCallback((handler: () => void) => {
    timelineRefresh.current = handler
    return () => { if (timelineRefresh.current === handler) timelineRefresh.current = null }
  }, [])
  const refreshHome = useCallback(() => {
    if (!timelineRefresh.current) return false
    timelineRefresh.current()
    return true
  }, [])
  const actions = useMemo(() => ({ registerPosted, registerRefresh, refreshHome }), [registerPosted, registerRefresh, refreshHome])

  return (
    <TimelineActionsContext.Provider value={actions}>
      {children}
      <MobileNav timelinePosted={timelinePosted} />
    </TimelineActionsContext.Provider>
  )
}
