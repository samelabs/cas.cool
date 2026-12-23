import { createHmac, timingSafeEqual } from 'node:crypto'
import { FEED_PAGE_SIZE } from '@/lib/feed-constants'
import { RECOMMENDATION_WINDOW } from '@/lib/feed-recommendation'

/** One page-size rule for timeline and search queries, including SSR:
 *  finite integers in [1, 50]; fractional sizes round down. */
export function normalizePageSize(value?: number): number {
  const size = value !== undefined && Number.isFinite(value) ? Math.trunc(value) : FEED_PAGE_SIZE
  return Math.min(Math.max(size, 1), 50)
}

export const MAX_PRIVATE_PAGE = 10000

/** Bound numbered private-list pages before converting to a database offset. */
export function normalizePrivatePage(value: string | null | undefined): number {
  const page = Number(value ?? 1)
  return Number.isFinite(page) ? Math.min(MAX_PRIVATE_PAGE, Math.max(1, Math.trunc(page))) : 1
}

/** Match the UTC millisecond timestamps emitted by our keyset cursors.
 *  Round-tripping rejects invalid calendar dates that Date normalizes. */
export function isCanonicalTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  const date = new Date(value)
  return !Number.isNaN(date.getTime()) && date.toISOString() === value
}

/** Validate timeline cursor format for both REST and MCP.
 *  - Compound cursor: <canonicalTimestamp>|<id>
 *  - For You window continuation: signed opaque cursor; legacy canonical timestamp also accepted.
 */
export function validateTimelineCursor(
  cursor: string,
  tab?: string,
  isSpecialFilter?: boolean,
  viewerId?: string | null,
): boolean {
  if (!cursor || typeof cursor !== 'string' || cursor.length > MAX_RECOMMENDATION_CURSOR_LENGTH) return false
  if (cursor.startsWith(RECOMMENDATION_CURSOR_PREFIX)) {
    return tab === 'foryou' && !isSpecialFilter && decodeRecommendationCursor(cursor, viewerId) !== null
  }
  const parts = cursor.split('|')
  if (parts.length === 2) {
    return isCanonicalTimestamp(parts[0]) && parts[1].length > 0
  }
  if (parts.length === 1 && tab === 'foryou' && !isSpecialFilter) {
    return isCanonicalTimestamp(parts[0])
  }
  return false
}

// ── Recommendation window continuation (opaque, viewer-bound) ──

const RECOMMENDATION_CURSOR_PREFIX = 'r1.'
const RECOMMENDATION_CURSOR_PURPOSE = 'cascool:recommendation_cursor:v1'
export const MAX_RECOMMENDATION_CURSOR_LENGTH = 6144

export interface RecommendationCursor {
  /** Oldest candidate in the chronological window, not the last ranked post. */
  boundary: { time: string; id: string }
  /** Ordered, unconsumed candidate IDs within that window. */
  remaining: string[]
  hasMore: boolean
}

const validCursorId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 64

function validRecommendationCursor(value: unknown): value is RecommendationCursor {
  if (!value || typeof value !== 'object') return false
  const state = value as RecommendationCursor
  return !!state.boundary && isCanonicalTimestamp(state.boundary.time)
    && validCursorId(state.boundary.id) && typeof state.hasMore === 'boolean'
    && Array.isArray(state.remaining) && state.remaining.length <= RECOMMENDATION_WINDOW
    && state.remaining.every(validCursorId) && new Set(state.remaining).size === state.remaining.length
}

function recommendationSignature(payload: string, viewerId?: string | null): string {
  // Bind to the current account (or anonymous) without exposing the account ID
  // in the cursor. A separate signing purpose prevents ancestor token reuse.
  return createHmac('sha256', getSecretKey())
    .update(JSON.stringify([RECOMMENDATION_CURSOR_PURPOSE, viewerId ?? null, payload]))
    .digest('base64url')
}

export function encodeRecommendationCursor(state: RecommendationCursor, viewerId?: string | null): string {
  if (!validRecommendationCursor(state)) throw new Error('Invalid recommendation cursor state.')
  const payload = Buffer.from(JSON.stringify(state)).toString('base64url')
  const cursor = RECOMMENDATION_CURSOR_PREFIX + payload + '.' + recommendationSignature(payload, viewerId)
  if (cursor.length > MAX_RECOMMENDATION_CURSOR_LENGTH) throw new Error('Recommendation cursor exceeds its size limit.')
  return cursor
}

export function decodeRecommendationCursor(cursor: string, viewerId?: string | null): RecommendationCursor | null {
  if (!cursor.startsWith(RECOMMENDATION_CURSOR_PREFIX) || cursor.length > MAX_RECOMMENDATION_CURSOR_LENGTH) return null
  const parts = cursor.slice(RECOMMENDATION_CURSOR_PREFIX.length).split('.')
  if (parts.length !== 2 || !parts.every(part => /^[a-zA-Z0-9_-]+$/.test(part))) return null
  const [payload, signature] = parts
  try {
    const expected = Buffer.from(recommendationSignature(payload, viewerId))
    const actual = Buffer.from(signature)
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null
    const decoded = Buffer.from(payload, 'base64url')
    if (decoded.toString('base64url') !== payload) return null
    const state: unknown = JSON.parse(decoded.toString('utf8'))
    return validRecommendationCursor(state) ? state : null
  } catch {
    return null
  }
}

// ── Ancestor Continuation Cursor (Target-Bound & Cryptographically Signed) ──

const ANCESTOR_CURSOR_PURPOSE = 'cascool:ancestor_cursor:v1'

function getSecretKey(): string {
  const secret = process.env.JWT_SECRET || process.env.AUTH_SECRET
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET environment variable is not set.')
    }
    return 'cascool-dev-secret-do-not-use-in-prod'
  }
  return secret
}

/**
 * Sign an opaque ancestor continuation cursor that cryptographically binds:
 * 1. The original discussion target post ID (`targetPostId`)
 * 2. The boundary ancestor post ID (`boundaryAncestorId`)
 * 3. A dedicated purpose string preventing signature reuse across features
 */
export function encodeAncestorCursor(targetPostId: string, boundaryAncestorId: string): string {
  const secret = getSecretKey()
  const payload = `${targetPostId}:${boundaryAncestorId}`
  const signature = createHmac('sha256', secret)
    .update(`${ANCESTOR_CURSOR_PURPOSE}:${payload}`)
    .digest('base64url')

  return Buffer.from(`${payload}:${signature}`).toString('base64url')
}

export type DecodeAncestorCursorResult =
  | { ok: true; boundaryAncestorId: string }
  | { ok: false; error: string }

/**
 * Decode and verify an ancestor continuation cursor:
 * - Checks format and base64url encoding
 * - Enforces exact target post binding (rejects cross-discussion cursor reuse)
 * - Verifies HMAC-SHA256 signature using timingSafeEqual (rejects tampering)
 */
export function decodeAndValidateAncestorCursor(
  cursor: string,
  expectedTargetPostId: string,
): DecodeAncestorCursorResult {
  if (typeof cursor !== 'string' || !cursor.trim()) {
    return { ok: false, error: 'Ancestor cursor must be a non-empty string.' }
  }

  let decodedText: string
  try {
    decodedText = Buffer.from(cursor.trim(), 'base64url').toString('utf8')
  } catch {
    return { ok: false, error: 'Malformed ancestor cursor encoding.' }
  }

  const parts = decodedText.split(':')
  if (parts.length !== 3) {
    return { ok: false, error: 'Malformed ancestor cursor format.' }
  }

  const [cursorTargetId, boundaryAncestorId, signature] = parts
  if (!cursorTargetId || !boundaryAncestorId || !signature) {
    return { ok: false, error: 'Incomplete ancestor cursor payload.' }
  }

  // 1. Enforce target post binding to prevent cross-discussion cursor reuse
  if (cursorTargetId !== expectedTargetPostId) {
    return { ok: false, error: 'Ancestor cursor does not belong to the requested target post.' }
  }

  // 2. Validate cryptographic signature
  try {
    const secret = getSecretKey()
    const payload = `${cursorTargetId}:${boundaryAncestorId}`
    const expectedSignature = createHmac('sha256', secret)
      .update(`${ANCESTOR_CURSOR_PURPOSE}:${payload}`)
      .digest('base64url')

    const sigBuf = Buffer.from(signature)
    const expBuf = Buffer.from(expectedSignature)
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return { ok: false, error: 'Invalid or tampered ancestor cursor signature.' }
    }
  } catch {
    return { ok: false, error: 'Failed to verify ancestor cursor signature.' }
  }

  return { ok: true, boundaryAncestorId }
}
