'use client'

import { createContext, useContext, useEffect } from 'react'
import type { SafePost } from '@/lib/types'

type PostedHandler = (post: SafePost) => void
type RefreshHandler = () => void

export const TimelineActionsContext = createContext<{
  registerPosted: (handler: PostedHandler) => () => void
  registerRefresh: (handler: RefreshHandler) => () => void
  refreshHome: () => boolean
} | null>(null)

/** Mobile posting and repeated Home activation use the mounted timeline. */
export function useMobileTimelinePosted(handler: PostedHandler | undefined) {
  const register = useContext(TimelineActionsContext)?.registerPosted
  useEffect(() => {
    if (register && handler) return register(handler)
  }, [register, handler])
}

export function useTimelineRefresh(handler: RefreshHandler) {
  const register = useContext(TimelineActionsContext)?.registerRefresh
  useEffect(() => {
    if (register) return register(handler)
  }, [register, handler])
}

export function useHomeRefresh() {
  return useContext(TimelineActionsContext)?.refreshHome
}
