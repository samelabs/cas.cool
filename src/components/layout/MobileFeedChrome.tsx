'use client'

import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react'
import { MobileNav } from './MobileNav'
import type { SafePost } from '@/lib/types'

type PostedHandler = (post: SafePost) => void
const TimelinePostedContext = createContext<((handler: PostedHandler) => () => void) | null>(null)

/** Reuse the timeline's own injection/refresh behavior for mobile creation. */
export function useMobileTimelinePosted(handler: PostedHandler | undefined) {
  const register = useContext(TimelinePostedContext)
  useEffect(() => {
    if (register && handler) return register(handler)
  }, [register, handler])
}

export function MobileFeedChrome({ children }: { children: ReactNode }) {
  const timelinePosted = useRef<PostedHandler | null>(null)
  const register = useCallback((handler: PostedHandler) => {
    timelinePosted.current = handler
    return () => { if (timelinePosted.current === handler) timelinePosted.current = null }
  }, [])
  return (
    <TimelinePostedContext.Provider value={register}>
      {children}
      <MobileNav timelinePosted={timelinePosted} />
    </TimelinePostedContext.Provider>
  )
}
