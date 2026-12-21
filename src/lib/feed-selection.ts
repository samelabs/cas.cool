/** Selection precedence belongs inside the service, not in the caller's results.
 * Reject independent selectors the chosen public feed would silently ignore.
 * Pagination (including an already validated cursor on the new-posts banner)
 * remains orthogonal. */
export function incompatibleSelection(sp: URLSearchParams, tab: 'latest' | 'following' | 'foryou'): string | null {
  const has = (key: string) => Boolean(sp.get(key))
  const relates = ['repliesOf', 'conversationOf'].some(has)
  const saved = ['likedBy', 'bookmarkedBy'].some(has)
  if (sp.has('casDiscussion') && (sp.get('casDiscussion') !== '1' || !has('cas') || tab !== 'latest' ||
      ['scope', 'author', 'repliesOf', 'conversationOf', 'ancestorsOf', 'likedBy', 'bookmarkedBy', 'since'].some(k => sp.has(k)))) {
    return 'CAS discussion requires an otherwise unfiltered Latest CAS list.'
  }
  if (has('cas') && (tab !== 'latest' || saved || has('since') || has('ancestorsOf'))) {
    return 'CAS filtering requires a Latest post list.'
  }
  if (has('ancestorsOf') && (tab !== 'latest' || saved || relates || has('since') || has('author') || has('scope'))) {
    return 'Ancestor lookup cannot be combined with other feed filters.'
  }
  if (saved && (tab !== 'latest' || has('likedBy') && has('bookmarkedBy') || has('since') || relates || has('author') || has('scope'))) {
    return 'Liked posts and bookmarks are separate lists without additional filters.'
  }
  if (has('author') && (tab !== 'latest' || has('since'))) return 'Author filtering requires a Latest post list.'
  if (has('scope') && (!has('author') || !['media', 'replies'].includes(sp.get('scope')!))) return 'Scope requires an author and must be media or replies.'
  if (relates && (tab !== 'latest' || has('since'))) return 'Conversation and reply filtering require a Latest post list.'
  return null
}
