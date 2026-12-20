'use client'

import { useEffect, useRef, useState } from 'react'
import { useToast } from '@/components/ui/Toast'
import { post } from '@/lib/api-client'
import { t } from '@/lib/i18n'
import { maxPostLength } from '@/lib/permissions'
import { replyDraftState } from '@/lib/reply-draft'
import type { SafePost, SafeUser } from '@/lib/types'
import { extractCASNumber } from '@/lib/utils'

export function useReplyComposer(
  postId: string,
  user: SafeUser | null,
  onReply: (reply: SafePost) => void,
) {
  const { showToast } = useToast()
  const [draft, setDraft] = useState({ postId, content: '' })
  const [feedback, setFeedback] = useState({ postId, error: '' })
  const [pendingPost, setPendingPost] = useState<string | null>(null)
  const inFlight = useRef(new Set<string>())
  const activePost = useRef<string | null>(postId)
  useEffect(() => {
    activePost.current = postId
    return () => { activePost.current = null }
  }, [postId])

  const content = draft.postId === postId ? draft.content : ''
  const error = feedback.postId === postId ? feedback.error : ''
  const limit = maxPostLength(user)
  const { text, remaining, valid } = replyDraftState(content, limit)
  const submitting = pendingPost === postId

  function change(content: string) {
    setDraft({ postId, content })
    if (error) setFeedback({ postId, error: '' })
  }

  async function send() {
    if (!user || !valid || inFlight.current.has(postId)) return false
    inFlight.current.add(postId)
    setPendingPost(postId)
    setFeedback({ postId, error: '' })
    try {
      const casNumber = extractCASNumber(text)
      const result = await post<SafePost>('/api/posts', {
        parentId: postId,
        content: text,
        casNumbers: casNumber ? [casNumber] : [],
        images: [],
      })
      if (!result.ok || !result.data) throw new Error(result.error || t.messages.failedToReply)
      if (activePost.current !== postId) return false
      onReply(result.data)
      setDraft({ postId, content: '' })
      showToast(t.messages.replyPosted, 'success', 2000)
      return true
    } catch (err) {
      if (activePost.current === postId) {
        setFeedback({ postId, error: err instanceof Error ? err.message : t.messages.failedToReply })
      }
      return false
    } finally {
      inFlight.current.delete(postId)
      if (activePost.current) setPendingPost((pending) => pending === postId ? null : pending)
    }
  }

  return { content, change, error, limit, remaining, submitting, canSubmit: valid && !submitting, send }
}

export type ReplyComposer = ReturnType<typeof useReplyComposer>
