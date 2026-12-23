import { Suspense, type ReactNode } from 'react'
import Link from 'next/link'
import PageHeader from '@/components/layout/PageHeader'
import SearchBox from '@/components/layout/SearchBox'
import { t } from '@/lib/i18n'
import { canSearch } from '@/lib/permissions'
import { getCurrentUser } from '@/lib/auth'

async function SearchControl() {
  const me = await getCurrentUser()
  return canSearch(me) ? (
    <div className="border-b border-line p-3"><SearchBox /></div>
  ) : (
    <p className="border-b border-line px-4 py-3 text-sm text-ink-muted">
      <Link prefetch={false} href={me ? '/verify' : '/login?next=%2Fexplore'} className="text-brand-ink hover:underline">
        {me ? t.explore.verifyToSearch : t.explore.signInToSearch}
      </Link>
    </p>
  )
}

// The search control has its own lifetime: a streamed result or a new query
// must not replace an already focused input or discard text typed into it.
export default function ExploreLayout({ children }: { children: ReactNode }) {
  return <>
    <PageHeader title={t.explore.title} backHref="/">
      <Suspense fallback={null}><SearchControl /></Suspense>
    </PageHeader>
    {children}
  </>
}
