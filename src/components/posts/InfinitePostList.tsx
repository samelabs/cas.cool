'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import Link from 'next/link'
import useSWRInfinite from 'swr/infinite'
import { useSWRConfig } from 'swr'
import { SWRInfiniteSeed } from '@/components/posts/SWRInfiniteSeed'
import { useBrowseScroll } from '@/components/posts/BrowseStateProvider'
import { PostCard } from '@/components/posts/PostCard'
import { FlaskIcon } from '@/components/icons'
import { postUrl } from '@/lib/shortCode'
import { swrFetcher } from '@/lib/api-client'
import type { SafePost } from '@/lib/types'

interface Page {
  posts: SafePost[]
  nextCursor: string | null
}

/**
 * SWR fetcher — the cache key is a real URL (/api/posts?... or /api/search?...).
 * swrFetcher does a same-origin GET and parses JSON.
 */
const fetcher = (url: string): Promise<Page> => swrFetcher<Page>(url)

export interface InfinitePostListHandle {
  /** Append a post to the first page of the SWR infinite cache (optimistic). */
  inject: (post: SafePost) => void
}

export interface InfinitePostListProps {
  /** Base API path without cursor, e.g. `/api/posts?tab=latest&tag=ethanol` */
  basePath: string
  /** SSR-seeded first page for instant render + hydration. */
  initialPosts: SafePost[]
  initialNextCursor: string | null
  /** A ranked feed's cursors belong to one ordered snapshot. */
  stableSnapshot?: boolean
  /** Optional empty-state message override. */
  emptyMessage?: string
  /** `'feed'` (default) renders PostCards; `'media'` renders an image grid. */
  variant?: 'feed' | 'media'
  /** Username to show as "replying to @user" on each card (post-detail replies). */
  replyingTo?: string
  /** When true, suppress the empty-state UI entirely (render nothing). */
  hideEmpty?: boolean
  /** When true, suppress the end-of-list separator (dashes + dot). */
  hideEndSeparator?: boolean
  /** Called on mount with a handle exposing cache mutation (for optimistic replies). */
  onReady?: (handle: InfinitePostListHandle) => void
}

function InfinitePostListInner({
  basePath,
  initialPosts,
  initialNextCursor,
  stableSnapshot = false,
  emptyMessage = t.feed.noPostsYet,
  variant = 'feed',
  replyingTo,
  hideEmpty = false,
  onReady,
}: InfinitePostListProps) {
  const getKey = useCallback(
    (pageIndex: number, prevPage: Page | null): string | null => {
      if (pageIndex === 0) return basePath
      if (!prevPage || !prevPage.nextCursor) return null
      const sep = basePath.includes('?') ? '&' : '?'
      return `${basePath}${sep}cursor=${encodeURIComponent(prevPage.nextCursor)}`
    },
    [basePath],
  )

  const { cache, mutate: mutatePage } = useSWRConfig()
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const { data, error, size, setSize, isValidating, mutate } = useSWRInfinite<Page>(
    getKey,
    fetcher,
    {
      revalidateFirstPage: !stableSnapshot,
      revalidateOnFocus: !stableSnapshot,
      revalidateOnReconnect: !stableSnapshot,
      revalidateIfStale: !stableSnapshot,
    },
  )

  // Expose cache mutation to parent for optimistic updates (e.g. new reply).
  useEffect(() => {
    if (!onReady) return
    onReady({
      inject: (post: SafePost) =>
        mutate(
          (pages) => {
            if (!pages) return pages
            const next = [...pages]
            if (next[0]) {
              next[0] = { ...next[0], posts: [...next[0].posts, post] }
            }
            return next
          },
          { revalidate: false },
        ),
    })
  }, [mutate, onReady])

  // Posts hidden by user-initiated delete. Lives in local state so the
  // deleted post disappears instantly from both the SSR seed and the
  // SWR-loaded pages. Cleared on navigation (component unmount).
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set())

  const handleDeleted = useCallback((postId: string) => {
    setHiddenIds((prev) => new Set(prev).add(postId))
    mutate(
      (pages) => {
        if (!pages) return pages
        const next = pages.map((p) =>
          p ? { ...p, posts: p.posts.filter((post) => post.id !== postId) } : p,
        )
        // The stable snapshot will not auto-refetch on return. Keep its
        // individual cursor pages consistent with the visible deletion.
        if (stableSnapshot) {
          for (let i = 0; i < next.length; i++) {
            const key = getKey(i, i === 0 ? null : next[i - 1])
            if (key && next[i]) void mutatePage(key, next[i], { revalidate: false })
          }
        }
        return next
      },
      { revalidate: false },
    )
  }, [mutate, stableSnapshot, getKey, mutatePage])

  const posts = useMemo<SafePost[]>(() => {
    const all = data ? data.flatMap((p) => (p ? p.posts : [])) : initialPosts
    return hiddenIds.size > 0 ? all.filter((p) => !hiddenIds.has(p.id)) : all
  }, [data, initialPosts, hiddenIds])

  // Browse-state lifecycle: scroll position is saved under this list's
  // basePath while visible and restored on back-navigation once the cached
  // pages make the document tall enough (identity-owned; cleared on
  // logout/login).
  useBrowseScroll(basePath, posts.length)

  const lastPage = data?.[data.length - 1]
  const MAX_PAGES = 50 // 1000 posts — prevents unbounded DOM growth
  const reachingEnd =
    (lastPage ? lastPage.nextCursor === null : initialNextCursor === null) ||
    (data?.length ?? 0) >= MAX_PAGES
  const isLoadingMore = isValidating && size > 0 && (data?.length ?? 0) < size && (data?.length ?? 0) > 0

  // Match the timeline's single continuation guard: button and observer
  // can fire before React commits the isValidating update.
  const paginationInFlight = useRef(false)
  const loadMore = useCallback(async () => {
    if (reachingEnd || error || isValidating || paginationInFlight.current) return
    paginationInFlight.current = true
    try { await setSize(s => s + 1) }
    catch { /* SWR keeps the existing pages and exposes its error. */ }
    finally { paginationInFlight.current = false }
  }, [reachingEnd, error, isValidating, setSize])
  const retry = useCallback(async () => {
    if (isValidating || paginationInFlight.current) return
    paginationInFlight.current = true
    try {
      if (!stableSnapshot) {
        await mutate()
      } else if (error?.message === 'Invalid cursor.') {
        // A rejected continuation can no longer resume this snapshot.
        // Fetch a new first page before discarding the visible old pages.
        const fresh = await fetcher(basePath)
        if (!mounted.current) return
        for (const key of cache.keys()) {
          if (key.startsWith(basePath + '&cursor=')) cache.delete(key)
        }
        await mutatePage(basePath, fresh, { revalidate: false })
        await mutate([fresh], { revalidate: false })
        await setSize(1)
      } else {
        // A transient continuation failure should retry the missing page,
        // not rerank the first page beneath the user's current position.
        await setSize(size)
      }
    } catch { /* The same retry action remains available. */ }
    finally { paginationInFlight.current = false }
  }, [isValidating, mutate, stableSnapshot, error, basePath, cache, mutatePage, setSize, size])

  const sentinelRef = useRef<HTMLDivElement>(null)
  const hasLeftViewportRef = useRef(false)
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || reachingEnd || error || isValidating) return

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) return
        if (entry.isIntersecting) {
          if (hasLeftViewportRef.current) {
            hasLeftViewportRef.current = false
            void loadMore()
          }
        } else {
          hasLeftViewportRef.current = true
        }
      },
      { rootMargin: '400px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [loadMore, reachingEnd, error, isValidating])

  if (posts.length === 0 && !isValidating && !error && reachingEnd) {
    if (hideEmpty) return null
    return (
      <div className="flex flex-col items-center px-4 py-16 text-center text-ink-muted">
        <FlaskIcon className="h-10 w-10 text-ink-faint" />
        <p className="mt-3 text-lg font-semibold text-ink-muted">{emptyMessage}</p>
      </div>
    )
  }

  return (
    <>
      {variant === 'media' ? (
        <div className="grid grid-cols-2 gap-0.5 p-2 sm:grid-cols-3">
          {posts
            .filter((p) => (p.images?.length ?? 0) > 0)
            .flatMap((p) =>
              p.images.map((src, i) => (
                <Link key={`${p.id}-${i}`} href={postUrl(p)} prefetch={false} className="aspect-square overflow-hidden bg-surface-hover">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover transition-opacity duration-150 hover:opacity-90" />
                </Link>
              )),
            )}
        </div>
      ) : (
        posts.map((p) => (
          <PostCard key={p.id} post={p} replyingTo={replyingTo} onDeleted={handleDeleted} />
        ))
      )}

      <div ref={sentinelRef} className="h-px w-full" aria-hidden />

      {isLoadingMore && (
        <div className="flex items-center justify-center gap-2 py-6 text-sm text-ink-faint">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-brand" />
          {t.common.loadingMore}
        </div>
      )}

      {!reachingEnd && !error && !isLoadingMore && (
        <button type="button" className="w-full py-4 text-sm font-medium text-brand-ink hover:bg-surface-hover disabled:opacity-60" onClick={loadMore} disabled={isValidating}>
          {t.feed.loadMore}
        </button>
      )}

      {error && (
        <div className="py-6 text-center text-sm text-danger">
          <p role="alert">{t.feed.failedToLoad}</p>
          <button type="button" className="mt-2 text-brand-ink hover:underline" onClick={retry} disabled={isValidating}>
            {t.common.retry}
          </button>
        </div>
      )}
    </>
  )
}

/**
 * Reusable cursor-based infinite post list.
 *
 * Wraps `useSWRInfinite` with an IntersectionObserver sentinel for
 * scroll-triggered pagination. The first page is seeded from SSR data
 * into the identity-owned browse cache (only when absent) so the initial
 * render is instant and hydratable; on back-navigation the same cache
 * restores the pages and cursors the user already loaded. Each instance's
 * `basePath` forms a unique SWR cache key.
 */
export function InfinitePostList(props: InfinitePostListProps) {
  const { basePath, initialPosts, initialNextCursor } = props

  const firstPage = useMemo<Page>(
    () => ({ posts: initialPosts, nextCursor: initialNextCursor }),
    [initialPosts, initialNextCursor],
  )

  return (
    <SWRInfiniteSeed cacheKey={basePath} page={firstPage}>
      {/* Route search-param changes can reuse this wrapper. Keep each SWR
          infinite instance on one basePath for its entire lifetime. */}
      <InfinitePostListInner key={basePath} {...props} />
    </SWRInfiniteSeed>
  )
}

export default InfinitePostList
