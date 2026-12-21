/**
 * Search service — first-page prefetch for SSR.
 * Mirrors the two-step UNION query used in the Server Action,
 * keeping trgm indexes usable.
 */

import { prisma } from '@/lib/db'
import { postInclude, serializePost, userSelect, serializeUsers } from '@/lib/serialize'
import { attachPostChemicals } from '@/lib/chemistry/post-views'
import { isCanonicalTimestamp, normalizePageSize } from '@/lib/pagination'
import type { SafePost, SafeUser } from '@/lib/types'

import { cjkBigramTokens } from '@/lib/cjk-bigrams'

export interface SearchFirstPage {
  posts: SafePost[]
  nextCursor: string | null
  users?: SafeUser[]
  chemicals?: Array<{ casNumber: string; name: string | null; postCount: number }>
}

/**
 * SSR search — first page only. Uses the same two-step UNION query as the
 * Server Action to keep trgm indexes usable.
 *
 * For client-side pagination, the Server Action calls this same function.
 */
export async function searchPostsFirstPage(
  query: string,
  currentUserId?: string | null,
  limit?: number,
): Promise<SearchFirstPage> {
  return searchPostsPage(query, currentUserId, undefined, limit)
}

/**
 * Cursor-paginated search page. The cursor format matches the timeline
 * cursor ("createdAt|id" ISO string + cuid), consumed by /api/search.
 */
export async function searchPostsAfterCursor(
  query: string,
  currentUserId?: string | null,
  cursor?: string,
  limit?: number,
): Promise<SearchFirstPage> {
  return searchPostsPage(query, currentUserId, cursor, limit)
}

async function searchPostsPage(
  query: string,
  currentUserId?: string | null,
  cursor?: string,
  limit?: number,
): Promise<SearchFirstPage> {
  const q = query.trim()
  if (q.length < 2) return { posts: [], nextCursor: null }

  const take = normalizePageSize(limit)
  const isCasLike = /[\d-]/.test(q) && q.replace(/[^0-9-]/g, '').length >= 3

  // Cursor → (createdAt, id) keyset predicate. NULL for the first page.
  let cursorDate: string | null = null
  let cursorId: string | null = null
  if (cursor) {
    const idx = cursor.indexOf('|')
    if (idx === -1) return { posts: [], nextCursor: null }
    cursorDate = cursor.slice(0, idx)
    cursorId = cursor.slice(idx + 1)
    // Strictly validate cursor format before binding:
    //  - date: valid canonical UTC timestamp (what nextCursor emits)
    //  - id:   exact id shapes the DB holds (uuid / cuid / tid_N / pid_N)
    if (!isCanonicalTimestamp(cursorDate)) {
      return { posts: [], nextCursor: null }
    }
    if (!/^(tid|pid)_[0-9]{1,20}$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^c[a-z0-9]{20,30}$/.test(cursorId)) {
      return { posts: [], nextCursor: null }
    }
  }
  const params: unknown[] = [`%${q}%`]
  // CJK bigram prefilter (see prisma/migrations/20261109233000_post_content_bigrams).
  // pg_trgm cannot index interior substrings < 3 chars, so 2-char Chinese
  // queries (the core chemistry vocabulary) full-scan. When the query
  // contains a CJK run of >= 2 chars, add a `content_bigrams @@ tsquery`
  // candidate prefilter on the same bigrams the DB column stores. The
  // content ILIKE below stays as the exact final arbiter, so result
  // semantics are unchanged (bigram false positives are rechecked away).
  const cjkBigrams = cjkBigramTokens(q)
  let bigramPredicate = ''
  if (cjkBigrams) {
    params.push(cjkBigrams.join(' & '))
    bigramPredicate = `AND p.content_bigrams @@ to_tsquery('simple', $${params.length})`
  }

  let cursorPredicate = ''
  if (cursorDate && cursorId) {
    params.push(cursorDate, cursorId)
    // Keyset pagination predicate using bound parameters — no string interpolation.
    // Explicit UTC conversion ensures naive timestamp(3) column matches the ISO UTC timestamp.
    cursorPredicate = `AND (p."createdAt", p.id) < ($${params.length - 1}::timestamptz AT TIME ZONE 'UTC', $${params.length})`
  }
  params.push(take)
  const limitParameter = `$${params.length}`

  // Two-step: UNION of content ILIKE + CAS join
  const branches: string[] = [`
    SELECT p.id, p."createdAt"
    FROM "Post" p
    WHERE p."parentId" IS NULL
      AND p."deletedAt" IS NULL
      AND p.content ILIKE $1
      ${bigramPredicate}
      ${cursorPredicate}
    ORDER BY p."createdAt" DESC, p.id DESC
    LIMIT ${limitParameter}
  `]

  if (isCasLike) {
    branches.push(`
      SELECT p.id, p."createdAt"
      FROM "Post" p
      JOIN "_ChemicalToPost" cp ON cp."B" = p.id
      JOIN "Chemical" c ON c.id = cp."A"
      WHERE p."parentId" IS NULL
        AND p."deletedAt" IS NULL
        AND c."casNumber" ILIKE $1
        ${cursorPredicate}
      ORDER BY p."createdAt" DESC, p.id DESC
      LIMIT ${limitParameter}
    `)
  }

  const unionSQL = `
    SELECT id FROM (
      ${branches.map(b => `(${b})`).join('\n        UNION\n        ')}
    ) sub
    ORDER BY "createdAt" DESC, id DESC
    LIMIT ${limitParameter}
  `

  const idRows = await prisma.$queryRawUnsafe<{ id: string }[]>(unionSQL, ...params)
  const ids = (idRows as { id: string }[]).map((r) => r.id)

  const posts = ids.length > 0
    ? await prisma.post.findMany({
        where: { id: { in: ids }, deletedAt: null },
        include: postInclude(currentUserId ?? undefined),
      }).then((rows) => {
        const orderMap = new Map(ids.map((id, i) => [id, i]))
        return rows.sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0))
      })
    : []

  const nextCursor =
    posts.length >= take && posts.length > 0
      ? `${posts[posts.length - 1].createdAt.toISOString()}|${posts[posts.length - 1].id}`
      : null

  return {
    posts: await attachPostChemicals(posts.map(serializePost)),
    nextCursor,
  }
}

/**
 * Search suggestions — users + chemicals (first page only, no cursor).
 */
export async function getSearchSuggestions(
  query: string,
  currentUserId?: string | null,
): Promise<{ users: SafeUser[]; followingIds: string[]; chemicals: Array<{ casNumber: string; name: string | null; postCount: number }>; partial: boolean }> {
  const q = query.trim()
  // Keep the established people-search eligibility boundary. In particular,
  // short/non-word terms have no useful interior trigrams on the User
  // indexes; do not turn a CAS/chemical search into a full User scan.
  const peopleEligible = q.length >= 3 && /[a-z]/i.test(q)
  const [peopleResult, chemicalResult] = await Promise.allSettled([
    peopleEligible ? prisma.user.findMany({
      where: {
        OR: [
          { username: { contains: q, mode: 'insensitive' } },
          { displayName: { contains: q, mode: 'insensitive' } },
        ],
      },
      select: userSelect,
      orderBy: [{ followerCount: 'desc' }, { id: 'asc' }],
      take: 5,
    }).then(serializeUsers) : Promise.resolve([]),
    getMatchingChemicals(q),
  ])
  let users = peopleResult.status === 'fulfilled' ? peopleResult.value : []
  const chemicals = chemicalResult.status === 'fulfilled' ? chemicalResult.value : []
  let partial = peopleResult.status === 'rejected' || chemicalResult.status === 'rejected'
  let followingIds: string[] = []
  if (currentUserId && users.length > 0) {
    try {
      const relations = await prisma.follow.findMany({
        where: { followerId: currentUserId, followingId: { in: users.map(u => u.id) } },
        select: { followingId: true },
      })
      followingIds = relations.map(r => r.followingId)
    } catch {
      // Do not render people cards with a guessed "not following" state.
      users = []
      partial = true
    }
  }
  return { users, followingIds, chemicals, partial }
}

/**
 * Matching chemicals for search entry-points (used by explore page).
 */
export async function getMatchingChemicals(
  query: string,
  limit: number = 5,
): Promise<Array<{ casNumber: string; name: string | null; postCount: number }>> {
  const q = query.trim()
  const isCasLike = /[\d-]/.test(q) && q.replace(/[^0-9-]/g, '').length >= 3
  if (!isCasLike && !/[a-z]/i.test(q)) return []

  return prisma.chemical.findMany({
    where: {
      postCount: { gt: 0 },
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        ...(isCasLike ? [{ casNumber: { contains: q } }] : []),
      ],
    },
    select: { casNumber: true, name: true, postCount: true },
    orderBy: { postCount: 'desc' },
    take: limit,
  })
}
