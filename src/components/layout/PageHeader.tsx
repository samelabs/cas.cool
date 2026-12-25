import Link from 'next/link'
import PublicBackLink from '@/components/layout/PublicBackLink'
import { t } from '@/lib/i18n'
import type { ReactNode } from 'react'

export interface PageHeaderProps {
  title: ReactNode
  subtitle?: string
  backHref?: string
  publicBack?: boolean
  children?: ReactNode
  right?: ReactNode
  /** Render the title as a div instead of h1 — for pages that provide
   *  their own content h1 (avoiding duplicate h1s for SEO). */
  heading?: boolean
}

function ArrowLeft({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="m12 19-7-7 7-7" />
      <path d="M19 12H5" />
    </svg>
  )
}

export default function PageHeader({
  title,
  subtitle,
  backHref,
  publicBack = false,
  children,
  right,
  heading = true,
}: PageHeaderProps) {
  return (
    <header className="sticky-header">
      <div className="relative flex items-center gap-4 px-4 h-[53px]">
        {publicBack ? (
          <PublicBackLink className="grid place-items-center w-11 h-11 -ml-2 rounded-full text-ink transition-[background-color,transform] duration-150 hover:bg-surface-hover active:scale-90 shrink-0">
            <ArrowLeft className="w-5 h-5" />
          </PublicBackLink>
        ) : backHref && (
          <Link
            prefetch={false}
            href={backHref}
            aria-label={t.common.back}
            className="grid place-items-center w-11 h-11 -ml-2 rounded-full text-ink transition-[background-color,transform] duration-150 hover:bg-surface-hover active:scale-90 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
        )}
        {/* Centered title — absolutely positioned so it's visually centered
            regardless of back button or right slot width. */}
        <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 max-w-[60%] text-center">
          {heading ? (
            <h1 className="text-base font-bold text-ink truncate leading-tight">
              {title}
            </h1>
          ) : (
            <div className="text-base font-bold text-ink truncate leading-tight">
              {title}
            </div>
          )}
          {subtitle && <p className="text-xs text-ink-muted truncate">{subtitle}</p>}
        </div>
        {right && <div className="ml-auto shrink-0">{right}</div>}
      </div>
      {children}
    </header>
  )
}
