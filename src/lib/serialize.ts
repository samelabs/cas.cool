// Helpers to turn Prisma query results into the safe, serializable shapes
// defined in src/lib/types.ts. Kept here so every page renders posts/users
// the exact same way.

import type { CorePost, SafeUser } from './types'

/** Shared Prisma `select` for the public, client-safe fields of a User. */
export const userSelect = {
  id: true,
  username: true,
  displayName: true,
  bio: true,
  avatar: true,
  banner: true,
  location: true,
  website: true,
  role: true,
  verificationStatus: true,
  verifiedAt: true,
  verificationExpiresAt: true,
  status: true,
  createdAt: true,
  postCount: true,
  followerCount: true,
  followingCount: true,
} as const

/**
 * Shared Prisma `include` for a core Post: author + engagement counts +
 * the current user's like / repost / bookmark state. Deliberately loads no
 * product relations — the chemical layer attaches compound tags per page
 * (`@/lib/chemistry/post-views`), so no per-post Chemical query exists.
 */
export function postInclude(currentUserId?: string | null) {
  // A guest cannot have viewer-specific interaction state. Leaving these
  // relations out also avoids empty SQL lookups for each post/quote batch.
  const viewerLookup = currentUserId
    ? { where: { userId: currentUserId }, select: { id: true } } as const
    : undefined
  const viewerState = { likes: viewerLookup, reposts: viewerLookup, bookmarks: viewerLookup }

  return {
    author: { select: userSelect },
    quotedPost: { include: { author: { select: userSelect }, ...viewerState } },
    // Only signed-in outer cards can expose an edit menu. Generated repost
    // identity comes from the real relation, not the shape of the text.
    // Guests and quote previews need no extra relation query.
    repost: currentUserId ? { select: { id: true } } : undefined,
    // Engagement counts remain in the Post columns for every viewer.
    ...viewerState,
  } as const
}

type RelationArr = { id: string }[] | undefined

interface RawPost {
  id: string
  shortCode?: string | null
  authorId: string
  parentId: string | null
  conversationId?: string | null
  content: string
  quotePostId?: string | null
  images: string[]
  /** Confirmed mentions (lowercase usernames) — gate for @token linking. */
  mentionUsernames?: string[]
  views: number
  // Denormalized engagement counts (H3/M14)
  likeCount: number
  replyCount: number
  repostCount: number
  bookmarkCount: number
  createdAt: Date
  updatedAt?: Date
  editedAt?: Date | null
  deletedAt?: Date | null
  author: SafeUser
  quotedPost?: RawPost | null
  parent?: { author: { username: string } } | null
  likes?: RelationArr
  reposts?: RelationArr
  repost?: { id: string } | null
  bookmarks?: RelationArr
}

export function serializePost(p: RawPost): CorePost {
  return {
    id: p.id,
    shortCode: p.shortCode ?? null,
    authorId: p.authorId,
    parentId: p.parentId,
    conversationId: p.conversationId ?? null,
    replyToUsername: p.parent?.author.username ?? null,
    content: p.content,
    quotePostId: p.quotePostId ?? null,
    ...(p.repost !== undefined ? { isPureRepost: p.repost !== null } : {}),
    quotedPost: p.quotedPost ? serializePost(p.quotedPost as RawPost) : null,
    images: p.images ?? [],
    mentionUsernames: p.mentionUsernames ?? [],
    views: p.views,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    editedAt: p.editedAt ?? null,
    deletedAt: p.deletedAt ?? null,
    author: serializeUser(p.author),
    _count: {
      replies: p.replyCount,
      likes: p.likeCount,
      reposts: p.repostCount,
      bookmarks: p.bookmarkCount,
    },
    liked: (p.likes?.length ?? 0) > 0,
    reposted: (p.reposts?.length ?? 0) > 0,
    bookmarked: (p.bookmarks?.length ?? 0) > 0,
  }
}

type RawUser = Omit<SafeUser, '_count'>

export function serializeUser(u: RawUser): SafeUser {
  return {
    ...u,
    _count: {
      posts: u.postCount ?? 0,
      followers: u.followerCount ?? 0,
      following: u.followingCount ?? 0,
    },
  }
}

/** Build a SafeUser[] with _count from a Prisma user query that used userSelect + _count. */
export function serializeUsers(
  users: RawUser[]
): SafeUser[] {
  return users.map(serializeUser)
}
