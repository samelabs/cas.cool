/**
 * Recommendation ranks only one bounded chronological window. Inputs are
 * existing denormalized counters, not per-post joins or view impressions.
 * Keep all candidates: diversity changes order, never membership.
 */
export const RECOMMENDATION_WINDOW = 50

export interface RecommendationCandidate {
  id: string
  authorId: string
  createdAt: Date
  likeCount: number
  replyCount: number
  repostCount: number
  bookmarkCount: number
  following: boolean
}

const nonnegative = (n: number) => Math.max(0, n)

function score(post: RecommendationCandidate, now: Date): number {
  const ageHours = Math.max(0, (now.getTime() - post.createdAt.getTime()) / 3_600_000)
  // Damped engagement and a positive freshness prior give new posts a chance;
  // neither yesterday's viral post nor a raw view count monopolizes the feed.
  const engagement = nonnegative(post.likeCount) + 2 * nonnegative(post.replyCount)
    + 2 * nonnegative(post.repostCount) + 0.5 * nonnegative(post.bookmarkCount)
  const freshness = 1 + ageHours / 24
  return (2 / freshness + Math.log1p(engagement) / Math.sqrt(freshness))
    * (post.following ? 1.15 : 1)
}

export function rankRecommendationWindow<T extends RecommendationCandidate>(candidates: readonly T[], now: Date): T[] {
  const ranked = candidates.map(post => ({ post, score: score(post, now) }))
    .sort((a, b) => b.score - a.score || b.post.createdAt.getTime() - a.post.createdAt.getTime()
      || (a.post.id === b.post.id ? 0 : a.post.id > b.post.id ? -1 : 1))

  // Round-robin by each author's rank within this window: show one strong
  // candidate from every author before allowing a second, without skipping
  // prolific authors' later posts. A single-author feed remains complete.
  const counts = new Map<string, number>()
  const rounds: T[][] = []
  for (const { post } of ranked) {
    const round = counts.get(post.authorId) ?? 0
    ;(rounds[round] ??= []).push(post)
    counts.set(post.authorId, round + 1)
  }
  return rounds.flat()
}
