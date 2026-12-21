import { describe, expect, it } from 'vitest'
import { postInclude, serializePost } from './serialize'
import type { SafeUser } from './types'

const interactionNames = ['likes', 'reposts', 'bookmarks'] as const

describe('post hydration with and without a viewer', () => {
  it.each([undefined, null])('does not join personal interaction rows for an anonymous viewer (%s)', (viewer) => {
    const include = postInclude(viewer)
    expect(include.author.select.username).toBe(true)
    expect(include.quotedPost.include.author.select.username).toBe(true)
    expect(include.repost).toBeUndefined()
    expect(include.quotedPost.include).not.toHaveProperty('repost')
    for (const name of interactionNames) {
      expect(include[name]).toBeUndefined()
      expect(include.quotedPost.include[name]).toBeUndefined()
    }
  })

  it('keeps personal interaction lookups for both the original and quoted post when signed in', () => {
    const include = postInclude('viewer')
    expect(include.repost).toEqual({ select: { id: true } })
    expect(include.quotedPost.include).not.toHaveProperty('repost')
    for (const name of interactionNames) {
      expect(include[name]).toEqual({ where: { userId: 'viewer' }, select: { id: true } })
      expect(include.quotedPost.include[name]).toEqual(include[name])
    }
  })

  it('keeps anonymous flags false while still exposing aggregate counts and the quote', () => {
    const author = { id: 'author', username: 'author' } as SafeUser
    const base = {
      authorId: author.id, author, parentId: null, content: 'quote text',
      images: [], views: 3, createdAt: new Date(0),
      likeCount: 5, replyCount: 3, repostCount: 2, bookmarkCount: 1,
    }
    const result = serializePost({
      ...base, id: 'post', content: 'post text',
      quotedPost: { ...base, id: 'quote' },
    })
    const expected = {
      liked: false, reposted: false, bookmarked: false,
      _count: { likes: 5, replies: 3, reposts: 2, bookmarks: 1 },
    }
    expect(result).toMatchObject({ ...expected, content: 'post text' })
    expect(result.quotedPost).toMatchObject({ ...expected, id: 'quote', content: 'quote text' })
    expect(result).not.toHaveProperty('isPureRepost')
    expect(result.quotedPost).not.toHaveProperty('isPureRepost')
    // Empty text alone cannot identify a generated repost; use the actual
    // binary relation only when explicitly queried for the outer post.
    const pure = serializePost({ ...base, id: 'repost', content: '', repost: { id: 'relation' }, quotedPost: { ...base, id: 'quote' } })
    expect(pure.isPureRepost).toBe(true)
    expect(pure.quotedPost).not.toHaveProperty('isPureRepost')
    expect(serializePost({ ...base, id: 'image', content: '', images: ['/uploads/image.png'], repost: null }).isPureRepost).toBe(false)
  })
})
