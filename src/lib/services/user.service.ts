/**
 * User service — profile lookups and trending chemicals.
 * Shared by Server Components (SSR) and Server Actions.
 */

import { cache } from 'react'
import { prisma } from '@/lib/db'
import { revalidateTag } from 'next/cache'
import { CHEMICAL_DISCOVERY_TAG } from './chemical-discovery'
import { userSelect, serializeUser } from '@/lib/serialize'
import type { SafeUser } from '@/lib/types'

// ─── User Lookups ─────────────────────────────────────────────

// All lookups wrapped in React cache() to deduplicate calls within a single
// request (e.g. generateMetadata + page component both calling
// getUserWithCounts for the same username → 1 DB round-trip instead of 2).

export const getUserByUsername = cache(async (username: string): Promise<SafeUser | null> => {
  const raw = await prisma.user.findUnique({ where: { username }, select: { ...userSelect } })
  return raw ? serializeUser(raw) : null
})

export const getUserById = cache(async (userId: string): Promise<SafeUser | null> => {
  const raw = await prisma.user.findUnique({ where: { id: userId }, select: { ...userSelect } })
  return raw ? serializeUser(raw) : null
})

export const getUserCounts = cache(async (userId: string): Promise<{ posts: number; followers: number; following: number }> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { postCount: true, followerCount: true, followingCount: true },
  })
  return user
    ? { posts: user.postCount, followers: user.followerCount, following: user.followingCount }
    : { posts: 0, followers: 0, following: 0 }
})

export const getUserWithCounts = cache(async (username: string): Promise<SafeUser | null> => {
  // getUserByUsername already returns _count populated from denormalized scalars.
  return getUserByUsername(username)
})

// ─── Trending ─────────────────────────────────────────────────

/** Best-effort invalidation after a committed post mutation. Cache failure
 *  must not turn a durable create/edit/delete into a failed response. */
export function revalidateTrending() {
  try {
    revalidateTag(CHEMICAL_DISCOVERY_TAG, 'max')
  } catch (error) {
    console.error('[Trending] cache revalidation failed:', error)
  }
}
