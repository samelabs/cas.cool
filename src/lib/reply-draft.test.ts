import { describe, expect, it } from 'vitest'
import { replyDraftState } from './reply-draft'

describe('reply editor validation', () => {
  it('does not send a blank draft', () => {
    expect(replyDraftState(' \n ', 300)).toEqual({ text: '', remaining: 300, valid: false })
  })

  it('matches the trimmed body accepted by the API', () => {
    expect(replyDraftState(' abc ', 3)).toEqual({ text: 'abc', remaining: 0, valid: true })
  })

  it('does not submit a non-empty reply that is over the limit', () => {
    expect(replyDraftState('a'.repeat(301), 300)).toMatchObject({ remaining: -1, valid: false })
  })
})
