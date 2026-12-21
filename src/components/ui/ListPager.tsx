import { t } from '@/lib/i18n'

export function ListPager({ previous, next, disabled = false }: { previous?: () => void; next?: () => void; disabled?: boolean }) {
  if (!previous && !next) return null
  return (
    <nav aria-label="Pagination" className="flex justify-between gap-3 py-4">
      <button type="button" disabled={disabled || !previous} onClick={previous} className="rounded-lg border border-line px-4 py-2 text-sm disabled:opacity-40">{t.common.previous}</button>
      <button type="button" disabled={disabled || !next} onClick={next} className="rounded-lg border border-line px-4 py-2 text-sm disabled:opacity-40">{t.common.next}</button>
    </nav>
  )
}
