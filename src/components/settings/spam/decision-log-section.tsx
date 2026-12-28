import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiRefreshLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Spinner } from '#/components/base/spinner/spinner'
import { ErrorState } from '#/components/application/errors/error-state'
import { Pagination } from '#/components/application/ui/pagination'
import {
  EmptyHint,
  PageSection,
} from '#/components/application/ui/page-section'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { listSpamDecisionsFn } from '#/server/fns/mail'
import type { ChipColor } from '#/components/base/badges/chip'
import type { TranslationKey } from '#/i18n/types'
import type { SpamDecisionOutcome } from '#/server/mail/spam'

const PAGE_SIZE = 20

const OUTCOME_KEYS: Record<SpamDecisionOutcome, TranslationKey<'settings'>> = {
  ham: 'spam.outcomeHam',
  spam: 'spam.outcomeSpam',
  trash: 'spam.outcomeTrash',
  archive: 'spam.outcomeArchive',
  reject: 'spam.outcomeReject',
  error: 'spam.outcomeError',
}

const OUTCOME_COLORS: Record<SpamDecisionOutcome, ChipColor> = {
  ham: 'lime',
  spam: 'yellow',
  trash: 'orange',
  archive: 'blue',
  reject: 'purple',
  error: 'rose',
}

export function DecisionLogSection() {
  const { t, i18n } = useTranslation('settings')
  // 用游标历史栈支持上一页/下一页：翻页不再触发深 OFFSET 扫描
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const cursor = cursors[cursors.length - 1]
  const offset = (cursors.length - 1) * PAGE_SIZE

  const query = useQuery({
    queryKey: queryKeys.spamDecisions(cursor ?? null),
    queryFn: async () =>
      unwrap(
        await listSpamDecisionsFn({
          data: { limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) },
        }),
      ),
    staleTime: 10_000,
  })

  function handlePageChange(nextOffset: number) {
    if (nextOffset > offset) {
      const nextCursor = query.data?.nextCursor
      if (nextCursor) setCursors((prev) => [...prev, nextCursor])
      return
    }
    if (nextOffset < offset) {
      setCursors((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev))
    }
  }

  const rows = query.data?.rows ?? []

  return (
    <PageSection
      title={t('spam.decisionTitle')}
      description={t('spam.decisionDesc')}
      actions={
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiRefreshLine}
          onClick={() => void query.refetch()}
        >
          {t('spam.decisionRefresh')}
        </Button>
      }
    >
      {query.isLoading ? (
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> {t('spam.decisionLoading')}
        </div>
      ) : null}

      {query.isError ? (
        <ErrorState
          compact
          title={t('spam.decisionLoadFailed')}
          error={query.error}
          onRetry={() => void query.refetch()}
          className="py-4"
        />
      ) : null}

      {query.isSuccess && rows.length === 0 ? (
        <EmptyHint>{t('spam.decisionEmpty')}</EmptyHint>
      ) : null}

      {rows.length > 0 ? (
        <>
          <div className="flex flex-col gap-2">
            {rows.map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span
                    className="truncate text-body-medium text-text-primary"
                    dir="auto"
                  >
                    {row.subject || t('spam.decisionNoSubject')}
                  </span>
                  <span
                    className="truncate text-caption-1-regular text-text-secondary"
                    dir="ltr"
                  >
                    {row.fromAddress || t('spam.decisionUnknownSender')}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-1 text-caption-1-regular text-text-tertiary">
                    <span>{formatDateTime(row.createdAt, i18n.language)}</span>
                    {row.probability !== null ? (
                      <span>
                        ·{' '}
                        {t('spam.decisionProbability', {
                          value: (row.probability * 100).toFixed(1),
                        })}
                      </span>
                    ) : null}
                    {row.model ? (
                      <span>
                        · <bdi dir="ltr">{row.model}</bdi>
                      </span>
                    ) : null}
                  </span>
                  {row.outcome === 'error' && row.error ? (
                    <span className="break-words text-caption-1-regular text-text-error-primary">
                      {row.error}
                    </span>
                  ) : null}
                </div>
                <Chip className="shrink-0" color={OUTCOME_COLORS[row.outcome]}>
                  {t(OUTCOME_KEYS[row.outcome])}
                </Chip>
              </div>
            ))}
          </div>

          <Pagination
            offset={offset}
            pageSize={PAGE_SIZE}
            count={rows.length}
            hasMore={query.data?.hasMore}
            onChange={handlePageChange}
          />
        </>
      ) : null}
    </PageSection>
  )
}
