'use client'

import { useEffect, useRef, useState } from 'react'

export const PULL_REFRESH_THRESHOLD = 54

export interface PullToRefreshState {
  pullDistance: number
  isPulling: boolean
  isRefreshing: boolean
  isArmed: boolean
}

interface PullToRefreshOptions {
  onRefresh: () => Promise<void>
  disabled?: boolean
  threshold?: number
  maxPull?: number
  resistance?: number
}

/** The active mobile feed owns the gesture, not the whole window. A
 * deliberate single-finger downward drag can arm at the top or after
 * scrolling to the top. Horizontal, multi-touch and cancelled gestures
 * never refresh; dialogs/portals outside the feed retain their own touch
 * handling. The indicator is an overlay, not a layout spacer. */
export function usePullToRefresh({
  onRefresh,
  disabled = false,
  threshold = PULL_REFRESH_THRESHOLD,
  maxPull = 90,
  resistance = 0.55,
}: PullToRefreshOptions): PullToRefreshState {
  const [pullDistance, setPullDistance] = useState(0)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const onRefreshRef = useRef(onRefresh)
  const disabledRef = useRef(disabled)

  useEffect(() => { onRefreshRef.current = onRefresh }, [onRefresh])
  useEffect(() => { disabledRef.current = disabled }, [disabled])

  useEffect(() => {
    const scroller = document.getElementById('feed-scroller')
    if (!scroller || !('ontouchstart' in window || navigator.maxTouchPoints > 0)) return
    const mobile = window.matchMedia('(max-width: 767px)')
    let mounted = true
    let refreshing = false
    let id: number | null = null
    let startX = 0
    let startY = 0
    let originY = 0
    let distance = 0
    let direction: 'pending' | 'down' = 'pending'
    let armed = false

    const reset = () => {
      id = null
      direction = 'pending'
      armed = false
      distance = 0
      if (mounted) setPullDistance(0)
    }
    const available = () => mobile.matches && !disabledRef.current && !refreshing

    const onTouchStart = (event: TouchEvent) => {
      if (!available() || event.touches.length !== 1) {
        if (id !== null) reset()
        return
      }
      // Let editable controls and in-feed overlays own their gestures.
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], dialog')) return
      const touch = event.touches[0]
      id = touch.identifier
      startX = touch.clientX
      startY = touch.clientY
      originY = startY
      direction = 'pending'
      distance = 0
      armed = scroller.scrollTop <= 1
    }

    const onTouchMove = (event: TouchEvent) => {
      if (id === null) return
      if (!available() || event.touches.length !== 1 || event.touches[0].identifier !== id) {
        reset()
        return
      }
      const touch = event.touches[0]
      const dx = touch.clientX - startX
      const dy = touch.clientY - startY
      if (direction === 'pending') {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return
        if (dy <= 0 || Math.abs(dx) >= Math.abs(dy)) { reset(); return }
        direction = 'down'
      }

      if (scroller.scrollTop > 1) {
        // The natural scroll consumes this part of the drag. Start the
        // visual pull only once the scrolling surface reaches its top.
        armed = false
        distance = 0
        setPullDistance(0)
        return
      }
      if (!armed) {
        armed = true
        originY = touch.clientY
      }
      const delta = touch.clientY - originY
      if (delta <= 0) {
        distance = 0
        setPullDistance(0)
        return
      }
      if (event.cancelable) event.preventDefault()
      distance = Math.min(delta * resistance, maxPull)
      setPullDistance(distance)
    }

    const onTouchEnd = async (event: TouchEvent) => {
      if (id === null) return
      const shouldRefresh = available() && armed && event.touches.length === 0 && distance >= threshold
      reset()
      if (!shouldRefresh) return
      refreshing = true
      setIsRefreshing(true)
      try {
        await onRefreshRef.current()
      } finally {
        refreshing = false
        if (mounted) setIsRefreshing(false)
      }
    }

    const onTouchCancel = () => reset()
    scroller.addEventListener('touchstart', onTouchStart, { passive: true })
    scroller.addEventListener('touchmove', onTouchMove, { passive: false })
    scroller.addEventListener('touchend', onTouchEnd, { passive: true })
    scroller.addEventListener('touchcancel', onTouchCancel, { passive: true })
    mobile.addEventListener('change', reset)

    return () => {
      mounted = false
      scroller.removeEventListener('touchstart', onTouchStart)
      scroller.removeEventListener('touchmove', onTouchMove)
      scroller.removeEventListener('touchend', onTouchEnd)
      scroller.removeEventListener('touchcancel', onTouchCancel)
      mobile.removeEventListener('change', reset)
    }
  }, [threshold, maxPull, resistance])

  return {
    pullDistance,
    isPulling: pullDistance > 0,
    isRefreshing,
    isArmed: pullDistance >= threshold,
  }
}
