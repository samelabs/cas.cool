'use client'

import { useEffect, useRef, useState } from 'react'

export const PULL_REFRESH_THRESHOLD = 56
export const PULL_REFRESH_HOLD_OFFSET = 52
const SETTLE_DURATION_MS = 240
const MIN_REFRESH_VISUAL_MS = 260

export type PullRefreshPhase = 'idle' | 'pulling' | 'armed' | 'refreshing' | 'settling'

export interface PullToRefreshState {
  pullDistance: number
  phase: PullRefreshPhase
  isPulling: boolean
  isRefreshing: boolean
  isArmed: boolean
  isActive: boolean
}

interface PullToRefreshOptions {
  onRefresh: () => Promise<void>
  disabled?: boolean
  threshold?: number
  maxPull?: number
  resistance?: number
}

/** Rubber-band curve: responsive near zero, progressively firmer toward maxPull. */
function applyRubberBand(delta: number, resistance: number, maxPull: number): number {
  if (delta <= 0) return 0
  return maxPull * (1 - Math.exp(-(delta * resistance) / maxPull))
}

/**
 * Mobile pull-to-refresh gesture attached to `#feed-scroller`.
 *
 * Keeps a continuous state machine (`idle -> pulling -> armed -> refreshing -> settling -> idle`)
 * so the feed surface can translate smoothly with GPU `translate3d`, dock at
 * `PULL_REFRESH_HOLD_OFFSET` while refreshing, and spring back cleanly on cancel
 * or completion without snapping or unmounting mid-animation.
 */
export function usePullToRefresh({
  onRefresh,
  disabled = false,
  threshold = PULL_REFRESH_THRESHOLD,
  maxPull = 104,
  resistance = 0.65,
}: PullToRefreshOptions): PullToRefreshState {
  const [pullDistance, setPullDistance] = useState(0)
  const [phase, setPhase] = useState<PullRefreshPhase>('idle')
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
    let settleTimer: ReturnType<typeof setTimeout> | null = null
    let id: number | null = null
    let startX = 0
    let startY = 0
    let originY = 0
    let distance = 0
    let direction: 'pending' | 'down' = 'pending'
    let armedAtTop = false
    let crossedThreshold = false

    const clearSettleTimer = () => {
      if (settleTimer !== null) {
        clearTimeout(settleTimer)
        settleTimer = null
      }
    }

    const settleToIdle = (immediate = false) => {
      clearSettleTimer()
      id = null
      direction = 'pending'
      armedAtTop = false
      crossedThreshold = false
      const hadOffset = distance > 0 || refreshing
      distance = 0
      if (!mounted) return
      setPullDistance(0)
      if (immediate || !hadOffset) {
        setPhase('idle')
        return
      }
      setPhase('settling')
      settleTimer = setTimeout(() => {
        settleTimer = null
        if (mounted && !refreshing && id === null) setPhase('idle')
      }, SETTLE_DURATION_MS)
    }

    const available = () => mobile.matches && !disabledRef.current && !refreshing

    const onTouchStart = (event: TouchEvent) => {
      if (!available() || event.touches.length !== 1) {
        if (id !== null) settleToIdle()
        return
      }
      // Let editable controls and in-feed overlays own their gestures.
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], dialog')) return
      clearSettleTimer()
      const touch = event.touches[0]
      id = touch.identifier
      startX = touch.clientX
      startY = touch.clientY
      originY = startY
      direction = 'pending'
      distance = 0
      crossedThreshold = false
      armedAtTop = scroller.scrollTop <= 1
    }

    const onTouchMove = (event: TouchEvent) => {
      if (id === null) return
      if (!available() || event.touches.length !== 1 || event.touches[0].identifier !== id) {
        settleToIdle()
        return
      }
      const touch = event.touches[0]
      const dx = touch.clientX - startX
      const dy = touch.clientY - startY
      if (direction === 'pending') {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return
        if (dy <= 0 || Math.abs(dx) >= Math.abs(dy)) {
          settleToIdle(true)
          return
        }
        direction = 'down'
      }

      if (scroller.scrollTop > 1) {
        armedAtTop = false
        crossedThreshold = false
        if (distance > 0) {
          distance = 0
          setPullDistance(0)
          setPhase('idle')
        }
        return
      }
      if (!armedAtTop) {
        armedAtTop = true
        originY = touch.clientY
      }
      const delta = touch.clientY - originY
      if (delta <= 0) {
        crossedThreshold = false
        if (distance > 0) {
          distance = 0
          setPullDistance(0)
          setPhase('idle')
        }
        return
      }
      if (event.cancelable) event.preventDefault()
      distance = applyRubberBand(delta, resistance, maxPull)
      const nowArmed = distance >= threshold
      if (nowArmed && !crossedThreshold) {
        crossedThreshold = true
        try { navigator.vibrate?.(10) } catch { /* ignore unsupported haptic */ }
      } else if (!nowArmed && crossedThreshold) {
        crossedThreshold = false
      }
      setPullDistance(distance)
      setPhase(nowArmed ? 'armed' : 'pulling')
    }

    const onTouchEnd = async (event: TouchEvent) => {
      if (id === null) return
      const shouldRefresh = available() && armedAtTop && event.touches.length === 0 && distance >= threshold
      id = null
      direction = 'pending'
      armedAtTop = false
      crossedThreshold = false

      if (!shouldRefresh) {
        settleToIdle()
        return
      }

      // Dock cleanly at the refresh resting offset instead of snapping to 0.
      clearSettleTimer()
      refreshing = true
      distance = PULL_REFRESH_HOLD_OFFSET
      if (mounted) {
        setPullDistance(PULL_REFRESH_HOLD_OFFSET)
        setPhase('refreshing')
      }
      const startedAt = Date.now()
      try {
        await onRefreshRef.current()
      } finally {
        const elapsed = Date.now() - startedAt
        if (elapsed < MIN_REFRESH_VISUAL_MS) {
          await new Promise((resolve) => setTimeout(resolve, MIN_REFRESH_VISUAL_MS - elapsed))
        }
        refreshing = false
        if (mounted) {
          distance = PULL_REFRESH_HOLD_OFFSET // ensure settleToIdle runs spring-back
          settleToIdle()
        }
      }
    }

    const onTouchCancel = () => settleToIdle()
    const onMediaChange = () => settleToIdle(true)

    scroller.addEventListener('touchstart', onTouchStart, { passive: true })
    scroller.addEventListener('touchmove', onTouchMove, { passive: false })
    scroller.addEventListener('touchend', onTouchEnd, { passive: true })
    scroller.addEventListener('touchcancel', onTouchCancel, { passive: true })
    mobile.addEventListener('change', onMediaChange)

    return () => {
      mounted = false
      clearSettleTimer()
      scroller.removeEventListener('touchstart', onTouchStart)
      scroller.removeEventListener('touchmove', onTouchMove)
      scroller.removeEventListener('touchend', onTouchEnd)
      scroller.removeEventListener('touchcancel', onTouchCancel)
      mobile.removeEventListener('change', onMediaChange)
    }
  }, [threshold, maxPull, resistance])

  return {
    pullDistance,
    phase,
    isPulling: phase === 'pulling' || phase === 'armed',
    isRefreshing: phase === 'refreshing',
    isArmed: phase === 'armed',
    isActive: phase !== 'idle',
  }
}
