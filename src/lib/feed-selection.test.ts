import { describe, expect, it } from 'vitest'
import { incompatibleSelection } from './feed-selection'

describe('post list selector contracts', () => {
  const validate = (query: string) => {
    const sp = new URLSearchParams(query)
    return incompatibleSelection(sp, (sp.get('tab') || 'latest') as 'latest' | 'foryou' | 'following')
  }
  it.each(['tab=foryou&author=a', 'since=2026-01-01&author=a', 'author=a&likedBy=b',
    'tab=following&scope=media', 'likedBy=a&bookmarkedBy=b', 'scope=replies', 'ancestorsOf=a&cas=64-17-5',
    'casDiscussion=1&cas=64-17-5&scope=media', 'tab=foryou&repliesOf=a'])('does not silently discard %s', query => {
    expect(validate(query)).not.toBeNull()
  })
  it.each(['tab=latest&author=a&scope=media', 'author=a&cas=64-17-5', 'tab=following&since=2026-01-01',
    'tab=foryou&since=2026-01-01', 'ancestorsOf=a&cursor=sample', 'likedBy=a', 'bookmarkedBy=b',
    'tab=latest&cas=64-17-5&casDiscussion=1', 'repliesOf=p', 'conversationOf=c'])('keeps independent valid selections: %s', query => {
    expect(validate(query)).toBeNull()
  })
})
