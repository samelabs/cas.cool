'use client'

import { scrollToY } from '@/lib/scroll-context'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import useSWRInfinite from 'swr/infinite'
import { useSWRConfig } from 'swr'
import { SWRInfiniteSeed } from '@/components/posts/SWRInfiniteSeed'
import { PostCard } from '@/components/posts/PostCard'
import TimelineTopBar from '@/components/posts/TimelineTopBar'
import { FlaskIcon } from '@/components/icons'
import { cn } from '@/lib/cn'
import { FEED_PAGE_SIZE } from '@/lib/feed-constants'
import {
  PULL_REFRESH_HOLD_OFFSET,
  PULL_REFRESH_THRESHOLD,
  type PullRefreshPhase,
  usePullToRefresh,
} from '@/lib/usePullToRefresh'
import { useTimelineRefresh } from '@/components/layout/TimelineActionsContext'
import { useBrowseScroll } from '@/components/posts/BrowseStateProvider'
import type { SafePost } from '@/lib/types'
import { useToast } from '@/components/ui/Toast'
import { get, swrFetcher } from '@/lib/api-client'

/** Build the cache key for a given page. This string is now purely a SWR
 *  cache identifier — the fetcher parses it back into getTimeline params. */
function pageKey(tab: string, cursor: string | null): string {
  const base = `/api/posts?tab=${tab}&take=${FEED_PAGE_SIZE}`
  return cursor ? `${base}&cursor=${encodeURIComponent(cursor)}` : base
}

interface Page {
  posts: SafePost[]
  nextCursor: string | null
}

/**
 * SWR fetcher — the cache key is a real URL (/api/posts?tab=...&cursor=...).
 * swrFetcher does a same-origin GET and parses JSON.
 */
const fetcher = (url: string): Promise<Page> => swrFetcher<Page>(url)

export interface TimelineFeedProps {
  initialPosts: SafePost[]
  initialNextCursor: string | null
  initialTab: TabId
  isLoggedIn: boolean
}

type TabId = 'foryou' | 'latest' | 'following'

// ─── Pull-to-refresh tray ───────────────────────────────────

const RING_RADIUS = 8
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

/**
 * Recessed pull-to-refresh tray positioned behind the translated feed surface.
 *
 * Out of document flow (absolute, zero height impact) while the feed body
 * moves via GPU `translate3d` — preserves CLS = 0.0000 while delivering
 * tactile rubber-band pull, threshold feedback (`isArmed`), docked refresh
 * state, and smooth spring-back without floating over tabs or posts.
 */
function PullIndicator({
  pullDistance,
  threshold,
  phase,
}: {
  pullDistance: number
  threshold: number
  phase: PullRefreshPhase
}) {
  if (phase === 'idle') return null

  const progress = Math.min(pullDistance / threshold, 1)
  const isRefreshing = phase === 'refreshing'
  const isArmed = phase === 'armed'
  const isPulling = phase === 'pulling' || phase === 'armed'
  const visibleHeight = Math.max(pullDistance, isRefreshing ? PULL_REFRESH_HOLD_OFFSET : 0)
  const opacity = isRefreshing ? 1 : phase === 'settling' ? 0 : Math.min(Math.max(progress * 1.15, 0.2), 1)
  const label = isRefreshing
    ? t.feed.refreshing
    : isArmed
      ? t.feed.releaseToRefresh
      : t.feed.pullToRefresh

  return (
    <div
      aria-live="polite"
      className={cn(
        'pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-center overflow-hidden select-none',
        !isPulling && 'transition-opacity duration-200 motion-reduce:transition-none',
      )}
      style={{
        height: `${PULL_REFRESH_HOLD_OFFSET}px`,
        opacity,
        transform: `translate3d(0, ${Math.max(0, (visibleHeight - PULL_REFRESH_HOLD_OFFSET) * 0.45)}px, 0)`,
      }}
    >
      <div className="flex items-center gap-2 text-xs font-medium text-ink-muted">
        <span
          aria-hidden
          className={cn(
            'relative grid h-6 w-6 place-items-center transition-transform duration-150 motion-reduce:transition-none',
            isArmed && 'scale-105',
          )}
        >
          {isRefreshing ? (
            <svg className="h-5 w-5 animate-spin text-brand motion-reduce:animate-none" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r={RING_RADIUS} stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.25" />
              <path
                d="M12 4a8 8 0 0 1 8 8"
                stroke="currentColor"
                strokeWidth="2.25"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <>
              <svg className="h-5 w-5 -rotate-90" viewBox="0 0 24 24" fill="none">
                <circle
                  cx="12"
                  cy="12"
                  r={RING_RADIUS}
                  className="text-line-strong"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <circle
                  cx="12"
                  cy="12"
                  r={RING_RADIUS}
                  className={isArmed ? 'text-brand' : 'text-brand/75'}
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={RING_CIRCUMFERENCE * (1 - progress)}
                />
              </svg>
              <svg
                className={cn(
                  'absolute h-2.5 w-2.5 transition-transform duration-150 motion-reduce:transition-none',
                  isArmed ? 'rotate-180 text-brand' : 'text-ink-muted',
                )}
                viewBox="0 0 12 12"
                fill="none"
              >
                <path
                  d="M6 2.5v7M3 6.75 6 9.5l3-2.75"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </>
          )}
        </span>
        <span role={isRefreshing ? 'status' : undefined} className={cn(isArmed && 'text-brand-ink')}>
          {label}
        </span>
      </div>
    </div>
  )
}

// ─── New posts banner ───────────────────────────────────────

/** Fixed overlay pill (same layer choice as PullIndicator): mounting an
 *  in-flow banner shifted the whole feed down — an overlay keeps the
 *  invitation visible without any layout shift. */
function NewPostsBanner({
  loading,
  onClick,
}: {
  loading: boolean
  onClick: () => void
}) {
  return (
    <div className="pointer-events-none fixed left-1/2 top-16 z-40 -translate-x-1/2">
      <button
        type="button"
        onClick={onClick}
        disabled={loading}
        className="pointer-events-auto flex items-center justify-center gap-1.5 rounded-full border border-brand/20 bg-brand-tint/90 px-4 py-2 text-sm font-bold text-brand shadow-md backdrop-blur-sm transition-colors hover:bg-brand-tint disabled:opacity-60"
        style={{ animation: 'banner-in 0.3s ease' }}
      >
        {loading ? (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
        ) : (
          <svg
            className="h-4 w-4"
            viewBox="0 0 24 24"
            fill="none"
          >
            <path
              d="M12 19V5M5 12l7-7 7 7"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
        {t.feed.newPostsAvailable}
      </button>
    </div>
  )
}

// ─── Tabs ───────────────────────────────────────────────────

function Tabs({
  tab,
  isLoggedIn,
  onChange,
}: {
  tab: TabId
  isLoggedIn: boolean
  onChange: (t: TabId) => void
}) {
  const tabs: { id: TabId; label: string }[] = [
    { id: 'foryou', label: t.feed.forYou },
    { id: 'latest', label: t.feed.latest },
    ...(isLoggedIn ? [{ id: 'following' as const, label: t.feed.following }] : []),
  ]

  return (
    <nav aria-label={t.feed.timelineNavigation} className="flex border-b border-line bg-surface">
      {tabs.map((t) => {
        const active = tab === t.id
        return (
          <button
            key={t.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(t.id)}
            className={cn(
              'relative flex-1 py-3.5 text-center text-base font-semibold transition-colors hover:bg-surface-hover',
              active ? 'text-ink' : 'text-ink-muted',
            )}
          >
            {t.label}
            {active && (
              <span className="absolute bottom-0 left-1/2 h-1 w-12 -translate-x-1/2 rounded-full bg-brand" />
            )}
          </button>
        )
      })}
    </nav>
  )
}

/** createdAt arrives as a real Date through RSC props but as a string
 *  through every API fetch (JSON round-trip). Normalize at the boundary
 *  before storing/comparing — mixed types silently broke the watermark
 *  (string.toISOString throws; string > Date is always false). */
const asDate = (d: Date | string): Date => (d instanceof Date ? d : new Date(d))

// ─── Main component ─────────────────────────────────────────

function TimelineFeedInner({
  initialPosts,
  tab,
  isLoggedIn,
  onTabChange,
}: Omit<TimelineFeedProps, 'initialTab' | 'initialNextCursor'> & {
  tab: TabId
  onTabChange: (t: TabId) => void
}) {
  const { showToast } = useToast()
  const [newPostsCount, setNewPostsCount] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const refreshInFlight = useRef<Promise<boolean> | null>(null)
  const paginationInFlight = useRef<Promise<unknown> | null>(null)
  const { cache, mutate: mutatePage } = useSWRConfig()

  // Watermark: timestamp of the newest post the user has acknowledged
  // seeing. Used as the "since" boundary for new-post detection. Updated
  // when: (a) initial mount from SSR data, (b) user creates a post,
  // (c) banner click / pull-to-refresh fetches new content.
  const newestSeenRef = useRef<Date | null>(
    tab !== 'foryou' && initialPosts.length > 0 ? asDate(initialPosts[0].createdAt) : null,
  )

  // Keep the URL in sync (shareable / refresh-stable) WITHOUT triggering a
  // full Next.js navigation (which would remount this component and lose state).
  // Pass the EXISTING history.state through: Next.js keeps its router
  // bookkeeping there, and replacing it with null breaks back-navigation
  // (popstate arrives without Next state → the router ignores it and the
  // previous page's tree stays mounted — reproduced on WebKit + Chromium,
  // 2026-10-28; see docs/FEED-PERF.md).
  useEffect(() => {
    if (typeof window === 'undefined') return
    const url = tab === 'foryou' ? '/' : `/?tab=${tab}`
    window.history.replaceState(window.history.state, '', url)
  }, [tab])

  const getKey = useCallback(
    (pageIndex: number, prevPage: Page | null): string | null => {
      if (pageIndex === 0) return pageKey(tab, null)
      if (!prevPage?.nextCursor) return null
      return pageKey(tab, prevPage.nextCursor)
    },
    [tab],
  )

  const {
    data,
    error,
    size,
    setSize,
    isValidating,
    mutate,
  } = useSWRInfinite<Page>(getKey, fetcher, {
    // Recommendation cursors form a snapshot. Keep its pages together
    // until the user explicitly refreshes from page one.
    revalidateFirstPage: tab !== 'foryou',
    revalidateOnFocus: tab !== 'foryou',
    revalidateOnReconnect: tab !== 'foryou',
    revalidateIfStale: tab !== 'foryou',
    initialSize: 1,
  })

  const posts = useMemo<SafePost[]>(() => {
    if (!data) return initialPosts
    return data.flatMap((p) => (p ? p.posts : []))
  }, [data, initialPosts])

  // ─── Browse-state lifecycle ───
  // While this feed is visible its scroll position is saved (per tab);
  // returning from a post detail restores it once the cached pages make
  // the document tall enough. Owned by the identity's BrowseStateProvider.
  useBrowseScroll(pageKey(tab, null), posts.length)

  // ─── Watermark sync with the visible feed top ───
  // SWR revalidation (mount / focus / back-navigation) silently swaps newer
  // posts into the first page while newestSeenRef may still hold its stale
  // SSR seed — the banner then re-appears (and its click becomes a no-op)
  // for posts already visible in the list. Whatever sits at the top of the
  // rendered feed counts as seen: advance the watermark with it.
  useEffect(() => {
    if (tab === 'foryou') return
    const first = data?.[0]?.posts?.[0]
    if (!first) return
    const top = asDate(first.createdAt)
    if (!newestSeenRef.current || top > newestSeenRef.current) {
      newestSeenRef.current = top
      setNewPostsCount(0)
    }
  }, [data, tab])

  const lastPage = data?.[data.length - 1]
  const MAX_PAGES = 50
  const reachingEnd =
    (!!lastPage && lastPage.nextCursor === null && (data?.length ?? 0) > 0) ||
    (data?.length ?? 0) >= MAX_PAGES
  const isLoadingMore =
    isValidating && size > 0 && (data?.length ?? 0) < size && (data?.length ?? 0) > 0

  // Keep SWR's individual page entries coherent with its aggregate list.
  // setSize reads those entries when extending the same snapshot.
  const updatePages = useCallback(
    (update: (pages: Page[] | undefined) => Page[] | undefined) =>
      mutate((pages) => {
        const next = update(pages)
        if (!next || next === pages) return next
        for (let i = 0; i < next.length; i++) {
          const page = next[i]
          if (!page || page === pages?.[i]) continue
          const key = getKey(i, i === 0 ? null : next[i - 1])
          if (key) void mutatePage(key, page, { revalidate: false })
        }
        return next
      }, { revalidate: false }),
    [mutate, getKey, mutatePage],
  )

  // ─── Refresh logic (shared by banner click + pull-to-refresh) ───

  // Pull, the banner and repeated Home activation share one request. If
  // pagination was already in flight, let it settle before replacing the
  // recommendation snapshot so an older request cannot write over it.
  const refreshNewPosts = useCallback((): Promise<boolean> => {
    if (refreshInFlight.current) return refreshInFlight.current
    setRefreshing(true)
    const task = Promise.resolve().then(async () => {
      try {
        if (paginationInFlight.current) await paginationInFlight.current.catch(() => undefined)
        if (!mounted.current) return false

        if (tab === 'foryou') {
          const firstKey = pageKey(tab, null)
          const result = await get<Page>(firstKey)
          if (!result.ok || !result.data) throw new Error(t.feed.failedToRefresh)
          if (!mounted.current) return false
          const fresh = result.data
          // Commit only after a successful fresh page. The browse provider
          // owns both SWR keys; obsolete cursor pages cannot reappear when
          // scrolling or returning after this explicit refresh.
          for (const key of cache.keys()) {
            if (key.startsWith(firstKey + '&cursor=')) cache.delete(key)
          }
          await mutatePage(firstKey, fresh, { revalidate: false })
          await mutate([fresh], { revalidate: false })
          await setSize(1)
          return true
        }

        const since = newestSeenRef.current
        // Empty chronological timeline has no watermark; refresh page one.
        if (!since || !data) {
          await mutate()
          return true
        }
        const result = await get<Page>(
          `/api/posts?tab=${tab}&since=${encodeURIComponent(since.toISOString())}&take=50`,
        )
        if (!result.ok || !result.data) throw new Error(t.feed.failedToRefresh)
        if (!mounted.current) return false
        const fetched = result.data.posts || []
        if (fetched.length > 0) {
          await updatePages(
            (pages) => {
              if (!pages || pages.length === 0) return pages
              const first = pages[0]
              const existingIds = new Set(pages.flatMap((p) => p ? p.posts.map((post) => post.id) : []))
              const toPrepend = fetched.filter((p) => !existingIds.has(p.id))
              if (toPrepend.length === 0) return pages
              return [{ ...first, posts: [...toPrepend, ...first.posts] }, ...pages.slice(1)]
            },
          )
          newestSeenRef.current = asDate(fetched[0].createdAt)
        }
        setNewPostsCount(0)
        return true
      } catch {
        if (mounted.current) showToast(t.feed.failedToRefresh, 'error')
        return false
      }
    }).finally(() => {
      refreshInFlight.current = null
      if (mounted.current) setRefreshing(false)
    })
    refreshInFlight.current = task
    return task
  }, [tab, data, mutate, mutatePage, cache, setSize, showToast, updatePages])

  const refreshOnPull = useCallback(async () => { await refreshNewPosts() }, [refreshNewPosts])
  const { pullDistance, phase, isPulling, isActive: isPullActive } = usePullToRefresh({
    onRefresh: refreshOnPull,
    disabled: refreshing,
  })

  const refreshHome = useCallback(() => {
    scrollToY(0)
    void refreshNewPosts()
  }, [refreshNewPosts])
  useTimelineRefresh(refreshHome)

  // ─── New posts banner polling (Latest only) ───

  useEffect(() => {
    // Banner + polling only on the Latest tab
    if (tab !== 'latest') return

    const watermark = newestSeenRef.current
    if (!watermark) return

    let cancelled = false

    const checkNewPosts = async () => {
      if (cancelled || document.hidden) return
      const since = newestSeenRef.current
      if (!since) return

      try {
        const result = await get<{ posts: SafePost[]; nextCursor: string | null }>(
          `/api/posts?tab=latest&since=${encodeURIComponent(since.toISOString())}&take=1`,
        )
        if (cancelled || !result.ok || !result.data) return
        if (!cancelled) setNewPostsCount(result.data.posts.length > 0 ? 1 : 0)
      } catch {
        // network errors are silent — next poll will retry
      }
    }

    // Initial check + 60s interval
    checkNewPosts()
    const interval = setInterval(checkNewPosts, 60_000)

    // Also check when the tab becomes visible (user returns to the site)
    const onVisibility = () => {
      if (!document.hidden) checkNewPosts()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [tab])

  // ─── Handlers ───

  const handlePosted = useCallback(
    (post: SafePost) => {
      updatePages(
        (pages) => {
          if (!pages || pages.length === 0) return pages
          const first = pages[0]
          if (first.posts.some((p) => p.id === post.id)) return pages
          return [{ ...first, posts: [post, ...first.posts] }, ...pages.slice(1)]
        },
      )
      // Advance watermark so the banner doesn't count the user's own post
      const createdAt = asDate(post.createdAt)
      if (!newestSeenRef.current || createdAt > newestSeenRef.current) {
        newestSeenRef.current = createdAt
      }
      scrollToY(0)
    },
    [updatePages],
  )

  const handleDeleted = useCallback(
    (postId: string) => {
      updatePages(
        (pages) => {
          if (!pages) return pages
          return pages.map((p) =>
            p ? { ...p, posts: p.posts.filter((post) => post.id !== postId) } : p,
          )
        },
      )
    },
    [updatePages],
  )

  const handleBannerClick = useCallback(async () => {
    const refreshed = await refreshNewPosts()
    if (refreshed) scrollToY(0, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')
  }, [refreshNewPosts])

  // ─── Infinite scroll ───

  const sentinelRef = useRef<HTMLDivElement>(null)
  const hasMore = !reachingEnd && Boolean(lastPage?.nextCursor)

  const loadMore = useCallback(async () => {
    if (!hasMore || error || isLoadingMore || paginationInFlight.current || refreshInFlight.current) return
    const pending = setSize((pages) => pages + 1)
    paginationInFlight.current = pending
    try {
      await pending
    } catch {
      // SWR exposes the failure alongside the existing pages.
    } finally {
      if (paginationInFlight.current === pending) paginationInFlight.current = null
    }
  }, [hasMore, error, isLoadingMore, setSize])

  const retry = useCallback(async () => {
    if (paginationInFlight.current || isValidating || refreshInFlight.current) return
    if (tab === 'foryou' && error?.message === 'Invalid cursor.') {
      // Only a rejected snapshot needs a new first page. A temporary
      // continuation failure should retain its pages and retry that cursor.
      await refreshNewPosts()
      return
    }
    const pending = tab === 'foryou' ? setSize(size) : mutate()
    paginationInFlight.current = pending
    try {
      await pending
    } catch {
      // The retry action stays available if the network is still unavailable.
    } finally {
      if (paginationInFlight.current === pending) paginationInFlight.current = null
    }
  }, [tab, isValidating, error, size, setSize, mutate, refreshNewPosts])

  useEffect(() => {
    const target = sentinelRef.current
    if (!target || !hasMore || error || isLoadingMore || refreshing) return

    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) void loadMore()
    }, { rootMargin: '300px' })
    observer.observe(target)
    return () => observer.disconnect()
  }, [hasMore, error, isLoadingMore, refreshing, loadMore])

  // ─── Render ───

  const handleTabChange = useCallback(
    (newTab: TabId) => {
      onTabChange(newTab)
    },
    [onTabChange],
  )

  const showBanner = tab === 'latest' && newPostsCount > 0 && !refreshing && !isPullActive
  const showTopRefreshBar = refreshing && !isPullActive

  return (
    <>
      <Tabs tab={tab} isLoggedIn={isLoggedIn} onChange={handleTabChange} />

      {showBanner && (
        <NewPostsBanner
          loading={refreshing}
          onClick={handleBannerClick}
        />
      )}

      <div className="relative">
        {showTopRefreshBar && (
          <div
            role="status"
            aria-label={t.feed.refreshing}
            className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-brand/15"
          >
            <div className="h-full w-full animate-pulse bg-brand" />
          </div>
        )}

        <PullIndicator
          pullDistance={pullDistance}
          threshold={PULL_REFRESH_THRESHOLD}
          phase={phase}
        />

        <div
          className={cn(
            'relative bg-surface',
            isPullActive && !isPulling && 'transition-transform duration-200 ease-out motion-reduce:transition-none',
          )}
          style={isPullActive ? { transform: `translate3d(0, ${pullDistance}px, 0)` } : undefined}
        >
          <TimelineTopBar onPosted={handlePosted} />

          {posts.length === 0 && !!data && !isValidating && !error && !hasMore ? (
            <div className="px-4 py-16 text-center text-ink-muted">
              <FlaskIcon className="mx-auto mb-3 h-10 w-10 text-ink-faint" />
              <p className="text-lg font-semibold text-ink-muted">
                {tab === 'following'
                  ? t.feed.noPostsFollowing
                  : t.feed.noPostsYet}
              </p>
              <p className="mt-1 text-sm">
                {tab === 'following'
                  ? t.feed.followingEmptyHint
                  : t.feed.forYouEmptyHint}
              </p>
            </div>
          ) : (
            <>
              {posts.map((p) => (
                <PostCard key={p.id} post={p} onDeleted={handleDeleted} />
              ))}

              {!data && !error && (
                <div className="py-6 text-center text-sm text-ink-faint">
                  {t.common.loadingEllipsis}
                </div>
              )}

              <div ref={sentinelRef} className="h-px w-full" aria-hidden />

              {isLoadingMore && (
                <div className="flex items-center justify-center gap-2 py-6 text-sm text-ink-faint">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-brand" />
                  {t.common.loadingMore}
                </div>
              )}

              {error ? (
                <div className="flex flex-col items-center gap-1 px-4 py-5 text-center">
                  <p role="status" className="text-sm text-ink-muted">{t.feed.failedToLoad}</p>
                  <button type="button" disabled={isValidating || refreshing} onClick={retry}
                    className="min-h-11 px-4 text-sm font-semibold text-brand hover:underline disabled:opacity-50">
                    {isValidating ? t.common.loadingEllipsis : t.common.retry}
                  </button>
                </div>
              ) : hasMore && !isLoadingMore && !refreshing && (
                <div className="px-4 py-2 text-center">
                  <button type="button" onClick={loadMore}
                    className="min-h-11 px-4 text-sm font-semibold text-brand hover:underline">
                    {t.feed.loadMore}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}

/**
 * TimelineFeed owns the tab lifecycle and seeds the SSR first page into
 * the identity-owned browse cache (BrowseStateProvider — mounted at the
 * app root, alive across route changes).
 *
 * Fresh visit: page 0 is a cache hit — no duplicate first-page fetch, and
 * the SSR nextCursor is available to pagination immediately.
 * Back-navigation: the seed is skipped (only-if-absent) and the previously
 * loaded pages, cursors and page count restore from the same cache, so
 * the feed reappears with every page the user had.
 *
 * The inner feed is keyed by tab: every tab gets its OWN useSWRInfinite
 * instance that never re-keys. Re-keying one instance across tabs let a
 * stale-key SWR revalidation pair with the new tab's fetcher and write
 * one tab's pages into the other's cache entry (reproduced 2026-10-28,
 * docs/FEED-PERF.md). Keying also gives each tab its own scroll memory —
 * switching back restores where that tab was.
 *
 * Back-navigation replays Next's router cache, which holds the SSR-time
 * tree — the tab the user switched to lives only in the URL (?tab=). The
 * URL's tab is adopted in the first-render state initializer (a client
 * mount, so no hydration mismatch; on full loads SSR props and URL
 * agree), so the feed mounts directly on the list the user was reading.
 *
 * Seeding must go through the cache provider, not SWRConfig's `fallback`:
 * useSWRInfinite (SWR 2.4) reads page data only from the cache provider
 * and never consults `config.fallback` — with `fallback`, page 0 counted
 * as uncached and every mount issued a duplicate first-page fetch (~22 KB
 * + one API roundtrip per pageview, measured 2026-10-28; see
 * docs/FEED-PERF.md).
 */
export function TimelineFeed(props: TimelineFeedProps) {
  const { initialPosts, initialNextCursor, initialTab } = props

  // Adopt the URL's tab on the very first render (see the doc comment
  // above). This is a client-side mount both on back-navigation (router
  // cache replays the SSR-time tree while the URL carries the real tab)
  // and on full loads — where SSR props and URL agree anyway, so the
  // initializer can never disagree with the hydrated markup.
  const [tab, setTab] = useState<TabId>(() => {
    if (typeof window === 'undefined') return initialTab
    const fromUrl = new URLSearchParams(window.location.search).get('tab')
    return fromUrl === 'latest' || fromUrl === 'following' ? fromUrl : 'foryou'
  })

  // The router can replay an SSR tree for Latest while the live URL points
  // at Following (or vice versa). Its posts and cursor belong exclusively
  // to initialTab; a cache miss on the URL tab must fetch that tab instead
  // of rendering or seeding the old tab's SSR page under the new key.
  const ssrMatchesTab = tab === initialTab
  const firstKey = pageKey(tab, null)
  const firstPage = useMemo<Page>(
    () => ({ posts: initialPosts, nextCursor: initialNextCursor }),
    [initialPosts, initialNextCursor],
  )

  const feed = (
    <TimelineFeedInner
      key={tab}
      initialPosts={ssrMatchesTab ? initialPosts : []}
      tab={tab}
      isLoggedIn={props.isLoggedIn}
      onTabChange={setTab}
    />
  )

  return ssrMatchesTab
    ? <SWRInfiniteSeed cacheKey={firstKey} page={firstPage}>{feed}</SWRInfiniteSeed>
    : feed
}

export default TimelineFeed
