import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { Spinner } from '#/components/base/spinner/spinner'
import { ErrorState } from '#/components/application/errors/error-state'
import { StatTile, PageSection } from '#/components/admin/ui'
import { adminOverviewFn, adminTrendsFn } from '#/server/fns/admin'
import {
  DailyVolumeChart,
  ProviderFailureBars,
} from '#/components/admin/charts'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/')({
  head: pageHead('admin:overview.pageTitle'),
  component: AdminOverview,
})

function AdminOverview() {
  const { t } = useTranslation('admin')
  const query = useQuery({
    queryKey: queryKeys.admin.overview,
    queryFn: async () => unwrap(await adminOverviewFn()),
    staleTime: 5_000,
  })
  const trends = useQuery({
    queryKey: queryKeys.admin.trends,
    queryFn: async () => unwrap(await adminTrendsFn()),
    staleTime: 60_000,
  })

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="size-6" />
      </div>
    )
  }

  if (query.isError) {
    return (
      <ErrorState
        error={query.error}
        title={t('overview.overviewFailed')}
        onRetry={() => void query.refetch()}
      />
    )
  }

  const data = query.data

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">
          {t('overview.heading')}
        </h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          {t('overview.description')}
        </p>
      </div>

      <div className="grid auto-rows-fr grid-cols-2 gap-3 xl:grid-cols-5">
        <StatTile label={t('overview.users')} value={data?.users ?? 0} />
        <StatTile
          label={t('overview.mailboxes')}
          value={data?.mailboxes ?? 0}
          hint={t('overview.mailboxesHint')}
        />
        <StatTile label={t('overview.messages')} value={data?.messages ?? 0} />
        <StatTile label={t('overview.sent')} value={data?.outbound ?? 0} />
        <StatTile
          className="col-span-2 xl:col-span-1"
          label={t('overview.failedWebhooks')}
          value={data?.failedWebhooks ?? 0}
          hint={t('overview.failedHint')}
        />
      </div>

      {trends.data ? (
        <div className="grid gap-5 xl:grid-cols-2">
          <PageSection
            title={t('overview.volumeTitle')}
            description={t('overview.volumeDesc')}
          >
            <DailyVolumeChart days={trends.data.days} />
          </PageSection>
          <PageSection
            title={t('overview.failureTitle')}
            description={t('overview.failureDesc')}
          >
            <ProviderFailureBars providers={trends.data.providers} />
          </PageSection>
        </div>
      ) : trends.isError ? (
        <ErrorState
          compact
          error={trends.error}
          title={t('overview.trendsFailed')}
          onRetry={() => void trends.refetch()}
        />
      ) : null}

      <div className="rounded-3xl border border-border-button-default bg-background-primary-default p-4 sm:p-5">
        <h3 className="text-headline-medium text-text-primary">
          {t('overview.guideTitle')}
        </h3>
        <ol className="mt-3 flex flex-col gap-2 text-body-regular text-text-secondary">
          <li>{t('overview.guide1')}</li>
          <li>{t('overview.guide2')}</li>
          <li>{t('overview.guide3')}</li>
          <li>{t('overview.guide4')}</li>
        </ol>
      </div>
    </div>
  )
}
