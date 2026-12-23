import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { postInclude } from '@/lib/serialize'
import { decodeRecommendationCursor, encodeRecommendationCursor, normalizePageSize, type RecommendationCursor } from '@/lib/pagination'
import { rankRecommendationWindow, RECOMMENDATION_WINDOW, type RecommendationCandidate } from '@/lib/feed-recommendation'

/**
 * Unified post feed layer. Every post-list query in the app goes through
 * `getFeed()`. No call site writes its own `prisma.post.findMany`.
 *
 * Chronological lists use compound time/id keysets. Recommendation ranks
 * bounded chronological windows and carries their fixed remaining IDs plus
 * the consumed chronological boundary in a signed continuation. Old For You
 * timestamps/keysets still continue as chronological tails.
 */

// ─── Constants ───────────────────────────────────────────────

/** Re-exported so server-side files importing from '@/lib/feed' still resolve.
 *  Client components MUST import directly from '@/lib/feed-constants' to avoid
 *  pulling Prisma (@prisma/client, @/lib/db) into the client bundle. */
export { FEED_PAGE_SIZE } from './feed-constants'

// ─── Types ───────────────────────────────────────────────────

/** Fully-typed Post with the standard `postInclude(userId)` relations. */
export type FeedPost = Prisma.PostGetPayload<{
  include: ReturnType<typeof postInclude>
}>

/** Keep following membership in SQL; avoid materializing every followed ID
 *  into the Node process for each feed request. Follow has a unique index on
 *  (followerId, followingId), so PostgreSQL can use an indexed EXISTS join. */
function followedAuthors(followerId: string): Prisma.UserWhereInput {
  return { followers: { some: { followerId } } }
}

export type FeedSort = 'latest' | 'recommended'

export interface FeedFilter {
  /** Posts by this author (user profile pages). */
  authorId?: string
  /** Posts by people this user follows (Following timeline). Resolved internally. */
  followingOf?: string
  /** Posts that are direct replies to this parent post ID (post detail page). */
  childOf?: string
  /** All posts in a conversation (flat — includes replies-to-replies).
   *  Value = conversation root post ID. Used by post-detail reply list. */
  conversationOf?: string
  /** Post IDs to exclude from results (e.g. posts already shown in thread chain). */
  excludeIds?: string[]
  /** `'root'` = top-level posts only; `'reply'` = any reply. */
  parentId?: 'root' | 'reply'
  /** Show parent author on explicitly mixed root/reply discussion lists. */
  includeReplyContext?: boolean
  /** Only posts with at least one image (profile Media tab). */
  hasImages?: boolean
  /** Posts bookmarked by this user (Bookmarks page). */
  bookmarkedBy?: string
}

interface FeedQueryBase {
  filter?: FeedFilter
  /** Opaque continuation or chronological keyset at legacy call sites. */
  cursor?: string
  /** Max posts to return (callers should clamp 1–50). */
  take: number
  /** Current user ID — passed to `postInclude` for interaction state. */
  userId?: string
  /** Sort direction. Default `'desc'` (newest first, standard feed).
   *  `'asc'` = oldest first, used for post-detail replies (Twitter-style). */
  order?: 'asc' | 'desc'
  /** Deduplicate by author — each author appears at most once per page.
   *  Used by the "latest" timeline to prevent spam. */
  dedupeByAuthor?: boolean
}

/** Product predicates are supported on chronological selection. The ranked
 *  first page uses its own SQL and cannot silently ignore a predicate. */
export type FeedQuery = FeedQueryBase & (
  | { sort: 'latest'; postWhere?: Prisma.PostWhereInput }
  | { sort: 'recommended'; postWhere?: never }
)

export interface FeedResult {
  posts: FeedPost[]
  nextCursor: string | null
}

// ─── Public API ──────────────────────────────────────────────

export async function getFeed(query: FeedQuery): Promise<FeedResult> {
  const { sort, cursor, userId, filter = {}, order, dedupeByAuthor, postWhere } = query
  const take = normalizePageSize(query.take)

  if (sort === 'recommended') {
    if (!cursor) return recommendationPage(userId, take)
    if (cursor.startsWith('r1.')) {
      const state = decodeRecommendationCursor(cursor, userId)
      if (!state) throw new Error('Invalid recommendation cursor.')
      return recommendationPage(userId, take, state)
    }
  }

  // Legacy For You timestamps/keysets continue chronologically, rather than
  // interpreting a cursor emitted by the old algorithm as a new ranked window.
  return chronologicalPage({
    userId,
    take,
    cursor,
    order: order ?? 'desc',
    filter: sort === 'recommended' ? { ...filter, parentId: 'root' } : filter,
    dedupeByAuthor,
    postWhere,
  })
}

// ─── Recommendation ──────────────────────────────────────────

async function nextRecommendationWindow(
  userId: string | undefined,
  boundary?: RecommendationCursor['boundary'],
): Promise<RecommendationCursor | null> {
  const before = boundary
    ? Prisma.sql`AND (p."createdAt", p.id) < (${new Date(boundary.time)}, ${boundary.id})`
    : Prisma.empty
  const followed = userId
    ? Prisma.sql`EXISTS (SELECT 1 FROM "Follow" f
        WHERE f."followerId" = ${userId} AND f."followingId" = c."authorId")`
    : Prisma.sql`false`
  // The existing partial root/deleted covering index bounds the chronological
  // candidate read before ranking or following lookup. Only 50 candidates
  // are scored; one extra narrow row answers whether an older window exists.
  const rows = await prisma.$queryRaw<RecommendationCandidate[]>(Prisma.sql`
    WITH candidates AS MATERIALIZED (
      SELECT p.id, p."authorId", p."createdAt", p."likeCount", p."replyCount",
        p."repostCount", p."bookmarkCount"
      FROM "Post" p
      WHERE p."parentId" IS NULL AND p."deletedAt" IS NULL
        ${before}
      ORDER BY p."createdAt" DESC, p.id DESC
      LIMIT ${RECOMMENDATION_WINDOW + 1}
    )
    SELECT c.*, ${followed} AS following
    FROM candidates c
    ORDER BY c."createdAt" DESC, c.id DESC
  `)
  const candidates = rows.slice(0, RECOMMENDATION_WINDOW)
  const oldest = candidates.at(-1)
  if (!oldest) return null
  return {
    boundary: { time: oldest.createdAt.toISOString(), id: oldest.id },
    remaining: rankRecommendationWindow(candidates, new Date()).map(post => post.id),
    hasMore: rows.length > RECOMMENDATION_WINDOW,
  }
}

function nextRecommendationCursor(state: RecommendationCursor, userId?: string): string | null {
  return state.remaining.length || state.hasMore ? encodeRecommendationCursor(state, userId) : null
}

async function recommendationPage(userId: string | undefined, take: number, initial?: RecommendationCursor): Promise<FeedResult> {
  let state = initial
  let fromCursor = !!initial
  // At most two windows/attempts, including one recovery from concurrent
  // deletion. A returned cursor always marks progress, even in that rare
  // case when every just-selected candidate was deleted before hydration.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!state || (!state.remaining.length && state.hasMore)) {
      state = await nextRecommendationWindow(userId, state?.boundary) ?? undefined
      fromCursor = false
    }
    if (!state) return { posts: [], nextCursor: null }

    // A continuation stores ranks, not content: re-check live eligibility
    // before choosing this page, never hydrate an entire unconsumed window.
    if (fromCursor && state.remaining.length) {
      const live = await prisma.post.findMany({
        where: { id: { in: state.remaining }, parentId: null, deletedAt: null },
        select: { id: true },
      })
      const liveIds = new Set(live.map(post => post.id))
      state = { ...state, remaining: state.remaining.filter(id => liveIds.has(id)) }
    }

    const ids = state.remaining.slice(0, take)
    state = { ...state, remaining: state.remaining.slice(take) }
    if (ids.length) {
      const hydrated = await prisma.post.findMany({
        where: { id: { in: ids }, parentId: null, deletedAt: null },
        include: postInclude(userId),
      })
      const byId = new Map(hydrated.map(post => [post.id, post]))
      const posts = ids.map(id => byId.get(id)).filter((post): post is FeedPost => post !== undefined)
      if (posts.length) return { posts, nextCursor: nextRecommendationCursor(state, userId) }
    }
    if (!state.remaining.length && !state.hasMore) return { posts: [], nextCursor: null }
    fromCursor = true
  }
  return { posts: [], nextCursor: state ? nextRecommendationCursor(state, userId) : null }
}

// ─── Chronological page ──────────────────────────────────────

interface ChronoParams {
  userId?: string
  take: number
  cursor?: string
  order: 'asc' | 'desc'
  filter: FeedFilter
  dedupeByAuthor?: boolean
  postWhere?: Prisma.PostWhereInput
}

type ChronologicalFeedDb = Pick<Prisma.TransactionClient, 'bookmark' | 'post'>

async function chronologicalPage(
  params: ChronoParams,
  db: ChronologicalFeedDb = prisma,
): Promise<FeedResult> {
  const { userId, take, cursor, order, filter, dedupeByAuthor, postWhere } = params
  const where: Prisma.PostWhereInput = { deletedAt: null }

  if (filter.parentId === 'root') where.parentId = null
  else if (filter.parentId === 'reply') where.parentId = { not: null }
  if (filter.childOf) where.parentId = filter.childOf
  if (filter.conversationOf) where.conversationId = filter.conversationOf
  if (filter.excludeIds && filter.excludeIds.length > 0) {
    where.id = { notIn: filter.excludeIds }
  }

  // Author filter: followingOf (resolved async) takes priority over authorId.
  if (filter.followingOf) {
    where.author = followedAuthors(filter.followingOf)
  } else if (filter.authorId) {
    where.authorId = filter.authorId
  }

  if (filter.hasImages) where.NOT = { images: { isEmpty: true } }

  // ── Author dedup (anti-spam): each author appears at most once per page.
  //    Only applies to the generic latest feed (root posts, no author or
  //    product filter). Uses a windowed approach: fetch recent posts via
  //    the createdAt index, then deduplicate in application code.
  if (dedupeByAuthor && !filter.bookmarkedBy && !filter.authorId && !postWhere) {
    return dedupedByAuthorPage({ userId, take, cursor, order, filter }, db)
  }

  // Bookmarks: join table ordering (Bookmark.createdAt, Bookmark.id) composite keyset.
  if (filter.bookmarkedBy) {
    const bookmarkWhere: Prisma.BookmarkWhereInput = {
      userId: filter.bookmarkedBy,
      post: { deletedAt: null },
    }
    if (cursor) {
      const [cursorDate, cursorId] = cursor.split('|')
      const d = new Date(cursorDate)
      bookmarkWhere.OR = [
        { createdAt: { lt: d } },
        { createdAt: d, id: { lt: cursorId } },
      ]
    }
    const bookmarks = await db.bookmark.findMany({
      where: bookmarkWhere,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: { id: true, createdAt: true, post: { include: postInclude(userId) } },
    })
    const posts = bookmarks.map((b) => b.post)
    const nextCursor =
      bookmarks.length > 0 && bookmarks.length >= take
        ? `${bookmarks[bookmarks.length - 1].createdAt.toISOString()}|${bookmarks[bookmarks.length - 1].id}`
        : null
    return { posts, nextCursor }
  }

  // Cursor pagination on (createdAt, id) — compound keyset.
  // Ordering is [{ createdAt: order }, { id: order }], so the cursor must
  // encode both fields to avoid skipping/ repeating posts that share the
  // same createdAt millisecond.
  // Cursor format: "<createdAtISO>|<id>"
  if (cursor) {
    const [cursorDate, cursorId] = cursor.split('|')
    const d = new Date(cursorDate)
    if (cursorId) {
      where.OR =
        order === 'desc'
          ? [{ createdAt: { lt: d } }, { createdAt: d, id: { lt: cursorId } }]
          : [{ createdAt: { gt: d } }, { createdAt: d, id: { gt: cursorId } }]
    } else {
      // Bare ISO is the documented legacy For You boundary: strictly older,
      // never interpret an absent ID as an equality predicate.
      where.createdAt = order === 'desc' ? { lt: d } : { gt: d }
    }
  }

  if (postWhere) where.AND = [postWhere]

  // For reply queries (profile Replies tab + post-detail conversation),
  // include the parent post's author username so PostCard can show
  // "Replying to @xxx".
  const include =
    filter.parentId === 'reply' || filter.conversationOf || filter.includeReplyContext
      ? { ...postInclude(userId), parent: { select: { author: { select: { username: true } } } } }
      : postInclude(userId)

  const posts = await db.post.findMany({
    where,
    include,
    orderBy: [{ createdAt: order }, { id: order }],
    take,
  })

  const nextCursor =
    posts.length > 0 && posts.length >= take
      ? `${posts[posts.length - 1].createdAt.toISOString()}|${posts[posts.length - 1].id}`
      : null

  return { posts, nextCursor }
}

export function getPostReplyFeed(
  postId: string,
  take: number,
  userId?: string,
  db?: ChronologicalFeedDb,
): Promise<FeedResult> {
  return chronologicalPage({
    filter: { childOf: postId },
    order: 'asc',
    take: normalizePageSize(take),
    userId,
  }, db)
}

// ─── Deduped-by-author page (anti-spam for latest feed) ──────

async function dedupedByAuthorPage(params: {
  userId?: string
  take: number
  cursor?: string
  order: 'asc' | 'desc'
  filter: FeedFilter
}, db: ChronologicalFeedDb): Promise<FeedResult> {
  const { userId, take, cursor, order, filter } = params

  // Windowed approach: fetch up to `take * 5` recent posts using the
  // createdAt index (fast), then deduplicate in application code.
  // This avoids DISTINCT ON scanning the entire 780K-row table.
  const fetchSize = Math.min(take * 5, 200)

  const where: Prisma.PostWhereInput = {
    deletedAt: null,
    parentId: null,
  }

  // Following filter
  if (filter.followingOf) {
    where.author = followedAuthors(filter.followingOf)
  }

  // Cursor pagination
  if (cursor) {
    const [cursorDate, cursorId] = cursor.split('|')
    const d = new Date(cursorDate)
    where.OR =
      order === 'desc'
        ? [{ createdAt: { lt: d } }, { createdAt: d, id: { lt: cursorId } }]
        : [{ createdAt: { gt: d } }, { createdAt: d, id: { gt: cursorId } }]
  }

  // The window is only for choosing authors. Do not hydrate relations for
  // candidates that will be discarded: each included post brings author,
  // quote and viewer-interaction queries into the feed path.
  const candidates = await db.post.findMany({
    where,
    orderBy: [{ createdAt: order }, { id: order }],
    take: fetchSize,
    select: { id: true, authorId: true, createdAt: true },
  })

  // Application-level dedup: keep first post per authorId
  const seen = new Set<string>()
  const selected: typeof candidates = []

  for (const post of candidates) {
    if (!seen.has(post.authorId)) {
      seen.add(post.authorId)
      selected.push(post)
    }
    if (selected.length >= take) break
  }

  // If unique authors in the window yielded fewer than `take` posts,
  // backfill from remaining unselected candidates. Backfilling MUST preserve
  // candidates' total order (createdAt desc, id desc) and advance the consumption boundary.
  if (selected.length < take && candidates.length > selected.length) {
    const selectedIds = new Set(selected.map((p) => p.id))
    for (const post of candidates) {
      if (!selectedIds.has(post.id)) {
        selected.push(post)
        selectedIds.add(post.id)
        if (selected.length >= take) break
      }
    }
    const candidateIdx = new Map(candidates.map((c, idx) => [c.id, idx]))
    selected.sort((a, b) => candidateIdx.get(a.id)! - candidateIdx.get(b.id)!)
  }

  const lastSelected = selected.length > 0 ? selected[selected.length - 1] : null
  const lastIndex = lastSelected
    ? candidates.findIndex((c) => c.id === lastSelected.id)
    : -1

  // Keyset cursor points to the exact consumption boundary:
  // There is a next page if:
  // 1. The window was full (candidates.length === fetchSize), meaning the DB
  //    may contain more rows beyond this window, OR
  // 2. Unconsumed candidates remain in the current window after lastIndex.
  const hasMore =
    selected.length > 0 &&
    (candidates.length === fetchSize || lastIndex < candidates.length - 1)

  const nextCursor =
    hasMore && lastSelected
      ? `${lastSelected.createdAt.toISOString()}|${lastSelected.id}`
      : null

  if (selected.length === 0) return { posts: [], nextCursor }
  const hydrated = await db.post.findMany({
    where: { id: { in: selected.map((post) => post.id) }, deletedAt: null },
    include: postInclude(userId),
  })
  const byId = new Map(hydrated.map((post) => [post.id, post]))
  const posts = selected
    .map((post) => byId.get(post.id))
    .filter((post): post is FeedPost => post !== undefined)

  return { posts, nextCursor }
}

// ─── New posts since timestamp ──────────────────────────────

/** Count root posts created after `since`, with optional filters.
 *  Used by the "N new posts" banner polling endpoint.
 *  Excludes posts by the requesting user (self) so their own freshly-created
 *  posts don't trigger the "N new posts" banner. */
export async function countNewPosts(params: {
  since: Date
  filter: FeedFilter
  excludeAuthorId?: string
}): Promise<number> {
  const { since, filter, excludeAuthorId } = params
  const where: Prisma.PostWhereInput = {
    deletedAt: null,
    parentId: null,
    createdAt: { gt: since },
  }

  if (excludeAuthorId) {
    where.authorId = { not: excludeAuthorId }
  }

  if (filter.followingOf) {
    where.author = followedAuthors(filter.followingOf)
  } else if (filter.authorId) {
    where.authorId = filter.authorId
  }

  return prisma.post.count({ where })
}

/** Fetch root posts created after `since`, newest-first. Used by the
 *  "N new posts" banner click and pull-to-refresh to prepend new content. */
export async function getNewPosts(params: {
  userId?: string
  since: Date
  filter: FeedFilter
  take: number
}): Promise<FeedPost[]> {
  const { userId, since, filter } = params
  const take = normalizePageSize(params.take)
  const where: Prisma.PostWhereInput = {
    deletedAt: null,
    parentId: null,
    createdAt: { gt: since },
  }

  if (filter.followingOf) {
    where.author = followedAuthors(filter.followingOf)
  } else if (filter.authorId) {
    where.authorId = filter.authorId
  }

  return prisma.post.findMany({
    where,
    include: postInclude(userId),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take,
  })
}
