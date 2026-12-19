/** Shared input contract for both reply editors. The API trims the body too. */
export function replyDraftState(content: string, limit: number) {
  const text = content.trim()
  const remaining = limit - text.length
  return { text, remaining, valid: text.length > 0 && remaining >= 0 }
}
