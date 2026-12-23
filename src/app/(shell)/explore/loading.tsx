import PageHeader from '@/components/layout/PageHeader'
import { t } from '@/lib/i18n'
import { ExploreRowsPlaceholder } from './placeholder'

export default function LoadingExplore() {
  return (
    <>
      <PageHeader title={t.explore.title} backHref="/" />
      <ExploreRowsPlaceholder />
    </>
  )
}
