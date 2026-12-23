import Link from 'next/link'
import { SearchIcon, TrendingIcon } from '@/components/icons'
import { t } from '@/lib/i18n'
import { VERSION } from '@/lib/version'
import { getCurrentUser } from '@/lib/auth'
import { canSearch } from '@/lib/permissions'
import { getSiteConfig } from '@/lib/site'

import { getChemicalDiscovery, type DiscoveryTopic } from '@/lib/services/chemical-discovery'

function TrendingRow({ rank, item }: { rank: number; item: DiscoveryTopic }) {
  return (
    <Link
      href={`/cas/${item.casNumber}`}
      prefetch={false}
      className="block rounded-xl px-4 py-2.5 transition-colors hover:bg-surface-hover"
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink-faint">
          #{rank}
        </span>
        <TrendingIcon className="h-3.5 w-3.5 text-brand" />
      </div>
      <p className="mt-0.5 truncate font-mono text-sm font-semibold text-brand-ink">
        CAS {item.casNumber}
      </p>
      {item.name && <p className="truncate text-sm text-ink-muted">{item.name}</p>}
    </Link>
  )
}

export async function RightPanel() {
  const [site, me, discovery] = await Promise.all([getSiteConfig(), getCurrentUser(), getChemicalDiscovery()])
  return (
    <div className="flex h-full w-full flex-col gap-4 px-4 py-2">
      {/* Search */}
      {canSearch(me) ? <form action="/explore" method="get" className="sticky top-0 z-10 bg-surface/80 py-2 backdrop-blur">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-faint" />
          <input
            type="search"
            name="q"
            placeholder={t.explore.sidebarSearchPlaceholder}
            aria-label={t.common.search}
            className="w-full rounded-full border border-transparent bg-surface-hover py-2.5 pl-12 pr-4 text-base text-ink placeholder:text-ink-faint focus:border-brand focus:bg-surface focus:outline-none transition-colors"
          />
        </div>
      </form> : (
        <Link prefetch={false} href={me ? "/verify" : "/login?next=%2Fexplore"} className="px-4 py-3 text-sm text-brand-ink hover:underline">
          {me ? t.explore.verifyToSearch : t.explore.signInToSearch}
        </Link>
      )}

      {/* Trending */}
      {discovery && <section className="overflow-hidden rounded-2xl bg-surface-hover/50">
        <h2 className="flex items-center gap-2 px-4 py-3 text-lg font-bold text-ink">
          <TrendingIcon className="h-5 w-5 text-brand" />
          {t.explore.discovery[discovery.period]}
        </h2>
        {discovery.items.length > 0 ? (
          <div className="flex flex-col">
            {discovery.items.slice(0, 5).map((item, i) => (
              <TrendingRow key={item.casNumber} rank={i + 1} item={item} />
            ))}
          </div>
        ) : (
          <p className="px-4 pb-4 text-sm text-ink-muted">
            {t.explore.noTrending}
          </p>
        )}
        <Link
          prefetch={false}
          href="/explore"
          className="block border-t border-line/50 px-4 py-3 text-sm text-brand-ink hover:bg-surface-hover"
        >
          {t.common.showMore}
        </Link>
      </section>}

      <footer className="px-1 text-xs leading-relaxed text-ink-faint">
        <p>
          <Link prefetch={false} href="/about" className="hover:text-ink-muted">{t.about.title}</Link> ·{' '}
          <Link prefetch={false} href="/explore" className="hover:text-ink-muted">{t.nav.explore}</Link> ·{' '}
          <Link prefetch={false} href="/settings" className="hover:text-ink-muted">{t.nav.settings}</Link>
        </p>
        <p className="mt-1">
          © {new Date().getFullYear()} {site.name} · {site.githubUrl ? (
            <Link href={site.githubUrl} target="_blank" rel="noopener noreferrer" className="hover:text-ink-muted">
              v{VERSION}
            </Link>
          ) : (
            <span>v{VERSION}</span>
          )}
        </p>
      </footer>
    </div>
  )
}

export default RightPanel
