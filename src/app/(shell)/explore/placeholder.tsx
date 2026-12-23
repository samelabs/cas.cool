import { t } from '@/lib/i18n'

export function ExploreRowsPlaceholder() {
  return (
    <div role="status" aria-label={t.common.loadingEllipsis} aria-busy="true">
      {[0, 1, 2].map(i => (
        <div key={i} aria-hidden="true" className="flex gap-3 border-b border-line px-4 py-4">
          <span className="h-10 w-10 shrink-0 rounded-full bg-surface-hover" />
          <div className="flex-1 space-y-2 py-1">
            <div className="h-3 w-1/3 rounded bg-surface-hover" />
            <div className="h-3 w-3/4 rounded bg-surface-hover" />
          </div>
        </div>
      ))}
    </div>
  )
}
