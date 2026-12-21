import { t } from '@/lib/i18n'

// CAS Registry Number extraction: e.g. "50-00-0", "64-17-5"
const CAS_REGEX = /\b(\d{2,7})-(\d{2})-(\d)\b/

export function extractCASNumber(text: string): string | null {
  const matches = text.match(CAS_REGEX)
  return matches && matches.length > 0 ? matches[0] : null
}
export function formatNumber(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M'
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K'
  return n.toString()
}

// Reuse the two fixed server-process formats for archived feed cards. This
// caches formatter objects only (never dates, post data or viewer state).
// In a live browser retain native local-zone formatting, including OS changes.
const cardDay = { month: 'short', day: 'numeric' } as const
const cardDayYear = { ...cardDay, year: 'numeric' } as const
let serverCardDay: Intl.DateTimeFormat | undefined
let serverCardDayYear: Intl.DateTimeFormat | undefined
let utcCardDay: Intl.DateTimeFormat | undefined
let utcCardDayYear: Intl.DateTimeFormat | undefined

export function timeAgo(date: Date | string, initialRenderEpoch?: number): string {
  const d = typeof date === 'string' ? new Date(date) : date
  // A serialized initial-render reference fixes both the elapsed-time
  // bucket and archived-date zone across server/browser hydration.
  const initial = initialRenderEpoch !== undefined
  const now = initial ? new Date(initialRenderEpoch) : new Date()
  const seconds = Math.floor((now.getTime() - d.getTime()) / 1000)

  if (seconds < 60) return t.time.now
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t.time.minutesAgo(minutes)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t.time.hoursAgo(hours)
  const days = Math.floor(hours / 24)
  if (days < 7) return t.time.daysAgo(days)

  // Same year: "Jun 5"  ·  Different year: "Jun 5, 2024"
  const sameYear = initial ? d.getUTCFullYear() === now.getUTCFullYear() : d.getFullYear() === now.getFullYear()
  if (initial && Number.isFinite(d.getTime())) {
    const format = sameYear
      ? (utcCardDay ??= new Intl.DateTimeFormat('en-US', { ...cardDay, timeZone: 'UTC' }))
      : (utcCardDayYear ??= new Intl.DateTimeFormat('en-US', { ...cardDayYear, timeZone: 'UTC' }))
    return format.format(d)
  }
  if (typeof window !== 'undefined' || !Number.isFinite(d.getTime())) {
    return d.toLocaleDateString('en-US', sameYear ? cardDay : cardDayYear)
  }
  const format = sameYear
    ? (serverCardDay ??= new Intl.DateTimeFormat('en-US', cardDay))
    : (serverCardDayYear ??= new Intl.DateTimeFormat('en-US', cardDayYear))
  return format.format(d)
}

export function truncate(str: string, max: number): string {
  if (str.length <= max) return str
  return str.slice(0, max - 1) + '…'
}

export function getInitials(name: string): string {
  return name.split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2)
}

export function sanitizeUsername(username: string): string {
  return username.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20)
}

/**
 * Serialize a JSON-LD object for safe embedding in a <script> tag.
 *
 * JSON.stringify does NOT escape "<" (nor U+2028/U+2029), so content like
 * "</script><script>alert(1)</script>" inside a post would break out of the
 * script tag — a stored XSS against every visitor of the page. Escaping as
 * \u003c keeps the JSON semantically identical for parsers.
 */
export function jsonLdScript(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}
