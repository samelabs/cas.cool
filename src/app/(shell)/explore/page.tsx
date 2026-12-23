import { Suspense } from 'react'
import { ExploreRowsPlaceholder } from './placeholder'
import Link from 'next/link'
import { t } from '@/lib/i18n'
import { PUBLIC_BROWSE_PAGE_SIZE } from '@/lib/feed-constants'
import { getCurrentUser } from '@/lib/auth'
import PageHeader from '@/components/layout/PageHeader'
import SearchBox from '@/components/layout/SearchBox'
import { ProfileCard } from '@/components/profile/ProfileCard'
import { InfinitePostList } from '@/components/posts/InfinitePostList'
import { TrendingIcon, FlaskIcon } from '@/components/icons'
import { canSearch } from '@/lib/permissions'
import { getChemicalDiscovery } from '@/lib/services/chemical-discovery'
import {
  searchPostsFirstPage,
  getSearchSuggestions,
} from '@/lib/services/search.service'
import { getTimelinePage } from '@/lib/services/post.service'
import { getSiteConfig } from '@/lib/site'
import type { SafePost, SafeUser } from '@/lib/types'
import type { Metadata } from 'next'

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSiteConfig()
  return {
    title: t.explore.title,
    alternates: { canonical: `${site.origin}/explore` },
  }
}

function asString(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? '' : v ?? ''
}

export default async function ExplorePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>
}) {
  const [sp, me] = await Promise.all([searchParams, getCurrentUser()])
  const q = asString(sp.q).trim()
  const searchAllowed = canSearch(me)
  const searching = searchAllowed && q.length > 0

  return (
    <>
      <PageHeader title={t.explore.title} backHref="/">
        {searchAllowed && (
          <div className="border-b border-line p-3">
            <SearchBox initialQuery={q} />
          </div>
        )}
        {!searchAllowed && (
          <p className="border-b border-line px-4 py-3 text-sm text-ink-muted">
            <Link prefetch={false} href={me ? '/verify' : '/login?next=%2Fexplore'} className="text-brand-ink hover:underline">
              {me ? t.explore.verifyToSearch : t.explore.signInToSearch}
            </Link>
          </p>
        )}
      </PageHeader>
      {!searching && <Suspense fallback={null}><DiscoverTopics /></Suspense>}
      <Suspense key={searching ? q : ''} fallback={<ExploreRowsPlaceholder />}>
        <ExploreResults q={q} searching={searching} userId={me?.id} />
      </Suspense>
    </>
  )
}

async function DiscoverTopics() {
  const discovery = await getChemicalDiscovery()
  if (!discovery) return null
  const { period, items } = discovery
  return (
    <section className="border-b border-line">
      <h2 className="flex items-center gap-2 px-4 py-3 text-lg font-bold text-ink">
        <TrendingIcon className="h-5 w-5 text-brand" />
        {t.explore.discovery[period]}
      </h2>
      {items.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-ink-muted">{t.explore.noTrending}</p>
      ) : (
        <div className="grid grid-cols-2">
          {items.map((c, i) => (
            <Link
              key={c.casNumber}
              href={`/cas/${c.casNumber}`}
              prefetch={false}
              className="border-b border-r border-line px-4 py-3 transition-colors hover:bg-canvas/80"
            >
              <p className="text-xs text-ink-muted">#{i + 1}</p>
              <p className="mt-0.5 font-mono text-sm font-semibold text-brand-ink">
                CAS {c.casNumber}
              </p>
              {c.name && <p className="truncate text-sm text-ink-muted">{c.name}</p>}
            </Link>
          ))}
        </div>
      )}
    </section>
  )
}

async function ExploreResults({ q, searching, userId }: { q: string; searching: boolean; userId?: string }) {
  let initialPosts: SafePost[] = []
  let nextCursor: string | null = null
  let basePath: string
  let users: SafeUser[] = []
  let followingIds = new Set<string>()
  let partialSuggestions = false
  let matchedChemicals: { casNumber: string; name: string | null; postCount: number }[] = []

  if (searching) {
    // Search: SSR first page + people and matching CAS/name entry points.
    const [postsResult, suggestionsResult] = await Promise.all([
      searchPostsFirstPage(q, userId, PUBLIC_BROWSE_PAGE_SIZE),
      getSearchSuggestions(q, userId),
    ])

    initialPosts = postsResult.posts
    nextCursor = postsResult.nextCursor
    users = suggestionsResult.users
    matchedChemicals = suggestionsResult.chemicals
    followingIds = new Set(suggestionsResult.followingIds)
    partialSuggestions = suggestionsResult.partial
    basePath = `/api/search?q=${encodeURIComponent(q)}&take=${PUBLIC_BROWSE_PAGE_SIZE}`
  } else {
    // Browse: SSR-seed with engagement-ranked recommended feed (first page).
    const result = await getTimelinePage({ tab: 'foryou', userId, take: PUBLIC_BROWSE_PAGE_SIZE })
    initialPosts = result.posts
    nextCursor = result.nextCursor
    basePath = `/api/posts?tab=foryou&take=${PUBLIC_BROWSE_PAGE_SIZE}`
  }

  return (
    <>
      {searching && matchedChemicals.length > 0 && (
        <section className="border-b border-line">
          {matchedChemicals.map((c) => (
            <Link
              key={c.casNumber}
              href={`/cas/${c.casNumber}`}
              prefetch={false}
              className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-hover"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-tint">
                <FlaskIcon className="h-5 w-5 text-brand" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-mono text-sm font-semibold text-brand-ink">
                  CAS {c.casNumber}
                </p>
                {c.name && <p className="truncate text-sm text-ink-muted">{c.name}</p>}
              </div>
              <span className="shrink-0 text-xs text-ink-faint">
                {t.common.postsCount(c.postCount)}
              </span>
            </Link>
          ))}
        </section>
      )}

      {searching && users.length > 0 && (
        <section className="border-b border-line">
          <h2 className="px-4 py-3 text-sm font-bold uppercase tracking-wide text-ink-faint">
            {t.explore.people}
          </h2>
          {users.map((u) => (
            <ProfileCard key={u.id} user={u} initialFollowing={followingIds.has(u.id)} />
          ))}
        </section>
      )}

      {partialSuggestions && (
        <p role="status" className="border-b border-line px-4 py-3 text-sm text-ink-muted">
          {t.explore.suggestionsUnavailable}{' '}
          {/* A full reload retries the SSR suggestions, without changing the query. */}
          <a href={`/explore?q=${encodeURIComponent(q)}`} className="text-brand-ink hover:underline">{t.common.retry}</a>
        </p>
      )}

      <InfinitePostList
        basePath={basePath}
        initialPosts={initialPosts}
        initialNextCursor={nextCursor}
        emptyMessage={searching && !users.length && !matchedChemicals.length ? t.explore.noResults(q) : t.explore.noPosts}
        hideEmpty={searching && (partialSuggestions || users.length > 0 || matchedChemicals.length > 0)}
      />
    </>
  )
}
