'use client'

import Link from 'next/link'
import { useMobileTimelinePosted } from '@/components/layout/TimelineActionsContext'
import { ComposeBox } from '@/components/posts/ComposeBox'
import { FlaskIcon } from '@/components/icons'
import { useAuth, useSite } from '@/components/Providers'
import { t } from '@/lib/i18n'
import type { SafePost } from '@/lib/types'

/**
 * Timeline top area — compact compose box for quick posting.
 *
 * User info and logout were removed now that the mobile header avatar
 * (MobileMenuDrawer) and desktop sidebar handle navigation + identity.
 *
 * For logged-out visitors, shows a login/register prompt with brand styling.
 */
export default function TimelineTopBar({
  onPosted,
}: {
  onPosted?: (post: SafePost) => void
}) {
  const { currentUser } = useAuth()
  const site = useSite()
  useMobileTimelinePosted(onPosted)

  if (!currentUser) {
    return (
      <div className="border-b border-line bg-brand-tint/30">
        <div className="flex flex-col items-center gap-3 px-4 py-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand/10 ring-1 ring-brand/20">
            <FlaskIcon className="h-6 w-6 text-brand" />
          </div>
          <p className="text-base font-semibold leading-snug text-ink">
            {site.tagline}
          </p>
          <p className="-mt-1 text-xs leading-snug text-ink-muted">
            {site.description}
          </p>
          <div className="mt-1 flex w-full items-center gap-3">
            <Link
              href="/login" prefetch={false}
              className="flex-1 rounded-full bg-surface py-2.5 text-center text-base font-bold text-brand-ink ring-1 ring-brand/30 transition-[background-color,transform] duration-150 hover:bg-brand-tint active:scale-[0.98]"
            >
              {t.auth.signIn}
            </Link>
            <Link
              href="/register" prefetch={false}
              className="flex-1 rounded-full bg-brand py-2.5 text-center text-base font-bold text-white transition-[background-color,transform] duration-150 hover:bg-brand-strong active:scale-[0.98]"
            >
              {t.auth.signUp}
            </Link>
          </div>
        </div>
      </div>
    )
  }

  // Logged in: just the compact compose box
  return (
    <div className="hidden border-b border-line md:block">
      <ComposeBox compact hideAvatar onPosted={onPosted} />
    </div>
  )
}
