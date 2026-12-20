import { cache } from 'react'
import { readPublicPost } from '@/lib/public-post-db'
import { getPostByShortCode, getPostChain, getPostReplies } from '@/lib/services/post.service'

const PUBLIC_REPLY_LIMIT = 5

/** Share one budgeted read between the public HTML and its metadata. */
export const getPublicPostPage = cache((code: string) => readPublicPost(async (db) => {
  const post = await getPostByShortCode(code, null, db)
  if (!post) return null

  // The transaction has one connection. Complete each batch before starting
  // the next so a timed-out read doesn't leave more statements queued in pg.
  const chain = post.parentId
    ? await getPostChain(post.id, post.conversationId || post.parentId, null, undefined, db)
    : null
  const replies = await getPostReplies(post.id, null, PUBLIC_REPLY_LIMIT, db)
  return { post, chain, replies }
}))
