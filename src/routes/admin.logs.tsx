import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiArrowRightSLine } from '@remixicon/react'

import { Chip } from '#/components/base/badges/chip'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '#/components/base/segmented-control/segmented-control'
import { Spinner } from '#/components/base/spinner/spinner'
import { ErrorState } from '#/components/application/errors/error-state'
import { Pagination } from '#/components/application/ui/pagination'
import { EmptyHint, PageSection } from '#/components/admin/ui'
import {
  WebhookEventDrawer,
  formatDuration,
  loadWebhookEventLogs,
  webhookKindLabel,
  webhookMailStatusLabel,
  webhookOutcomeText,
  webhookStatusColor,
  webhookStatusLabel,
} from '#/components/admin/webhook-event-drawer'
import type {
  WebhookLogRow,
  WebhookStatusFilter,
} from '#/components/admin/webhook-event-drawer'
import { adminListAuditFn, adminListUnroutedFn } from '#/server/fns/admin'
import { formatDateTime, unwrap } from '#/lib/api'
import { auditActionKey } from '#/lib/audit-labels'
import { queryKeys } from '#/lib/query-keys'
import { pageHead } from '#/lib/page-title'
import { cx } from '#/utils/cx'
import { directionalIconClass } from '#/utils/directional-icon'
import type { TranslationKey } from '#/i18n/types'

export const Route = createFileRoute('/admin/logs')({
  head: pageHead('admin:logs.pageTitle'),
  component: AdminLogs,
})

const TARGET_TYPE_KEYS: Partial<Record<string, TranslationKey<'admin'>>> = {
  auth_provider: 'logs.targetAuthProvider',
  domain: 'logs.targetDomain',
  level_upgrade_code: 'logs.targetUpgradeCode',
  mailbox: 'logs.targetMailbox',
  provider: 'logs.targetProvider',
  site: 'logs.targetSite',
  user: 'logs.targetUser',
  user_level: 'logs.targetLevel',
  webhook: 'logs.targetWebhook',
}

const WEBHOOK_FILTERS: {
  id: WebhookStatusFilter | 'all'
  key: TranslationKey<'admin'>
}[] = [
  { id: 'all', key: 'logs.webhookFilterAll' },
  { id: 'processed', key: 'logs.webhookProcessed' },
  { id: 'failed', key: 'logs.webhookFailed' },
  { id: 'ignored', key: 'logs.webhookIgnored' },
  { id: 'received', key: 'logs.webhookReceived' },
]

const UNROUTED_REASON_KEYS: Partial<Record<string, TranslationKey<'admin'>>> = {
  unknown: 'logs.reasonUnknown',
  expired: 'logs.reasonExpired',
  domain_disabled: 'logs.reasonDomainDisabled',
  mailbox_disabled: 'logs.reasonMailboxDisabled',
  account_disabled: 'logs.reasonAccountDisabled',
  provider_mismatch: 'logs.reasonProviderMismatch',
  blocked: 'logs.reasonBlocked',
  spam: 'logs.reasonSpam',
}

function targetTypeKey(type: string | null): TranslationKey<'admin'> | null {
  return type ? (TARGET_TYPE_KEYS[type] ?? null) : null
}

const PAGE_SIZE = 50

type Tab = 'audit' | 'webhook' | 'unrouted'

function AdminLogs() {
  const { t, i18n } = useTranslation('admin')
  const [tab, setTab] = useState<Tab>('audit')
  const [offset, setOffset] = useState(0)
  const [webhookFilter, setWebhookFilter] = useState<
    WebhookStatusFilter | 'all'
  >('all')
  const [selectedWebhook, setSelectedWebhook] = useState<WebhookLogRow | null>(
    null,
  )

  function actionLabel(action: string) {
    const key = auditActionKey(action)
    return key ? t(key) : action
  }

  function unroutedReasonLabel(reason: string) {
    const key = UNROUTED_REASON_KEYS[reason]
    return key ? t(key) : reason
  }

  const audit = useQuery({
    queryKey: queryKeys.admin.audit(offset),
    queryFn: async () =>
      unwrap(await adminListAuditFn({ data: { limit: PAGE_SIZE, offset } })),
    enabled: tab === 'audit',
    staleTime: 5_000,
  })
  const events = useQuery({
    queryKey: queryKeys.admin.webhookEvents(
      offset,
      webhookFilter === 'all' ? undefined : webhookFilter,
    ),
    queryFn: () =>
      loadWebhookEventLogs(
        offset,
        webhookFilter === 'all' ? undefined : webhookFilter,
      ),
    enabled: tab === 'webhook',
    staleTime: 5_000,
  })
  const unrouted = useQuery({
    queryKey: queryKeys.admin.unrouted(offset),
    queryFn: async () =>
      unwrap(await adminListUnroutedFn({ data: { limit: PAGE_SIZE, offset } })),
    enabled: tab === 'unrouted',
    staleTime: 5_000,
  })

  const active = tab === 'audit' ? audit : tab === 'webhook' ? events : unrouted
  const rows = active.data?.rows ?? []

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title={t('logs.title')}
        description={t('logs.description')}
        actions={
          <SegmentedControl
            selectedKeys={[tab]}
            onSelectionChange={(keys) => {
              const next = Array.from(keys)[0]
              if (
                next === 'audit' ||
                next === 'webhook' ||
                next === 'unrouted'
              ) {
                setTab(next)
                setOffset(0)
              }
            }}
            aria-label={t('logs.tabAria')}
          >
            <SegmentedControlItem id="audit">
              {t('logs.tabAudit')}
            </SegmentedControlItem>
            <SegmentedControlItem id="webhook">
              {t('logs.tabWebhook')}
            </SegmentedControlItem>
            <SegmentedControlItem id="unrouted">
              {t('logs.tabUnrouted')}
            </SegmentedControlItem>
          </SegmentedControl>
        }
      >
        {tab === 'webhook' ? (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <SegmentedControl
              selectedKeys={[webhookFilter]}
              onSelectionChange={(keys) => {
                const next = Array.from(keys)[0]
                if (
                  next === 'all' ||
                  next === 'processed' ||
                  next === 'failed' ||
                  next === 'ignored' ||
                  next === 'received'
                ) {
                  setWebhookFilter(next)
                  setOffset(0)
                }
              }}
              aria-label={t('logs.webhookFilterAria')}
            >
              {WEBHOOK_FILTERS.map((item) => (
                <SegmentedControlItem key={item.id} id={item.id}>
                  {t(item.key)}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          </div>
        ) : null}

        {active.isLoading ? (
          <div className="flex justify-center py-8">
            <Spinner className="size-5" />
          </div>
        ) : null}

        {active.isError ? (
          <ErrorState
            error={active.error}
            title={t('logs.loadFailed')}
            onRetry={() => void active.refetch()}
          />
        ) : null}

        {!active.isLoading && !active.isError && rows.length === 0 ? (
          <EmptyHint>
            {tab === 'audit'
              ? t('logs.emptyAudit')
              : tab === 'webhook'
                ? t('logs.emptyWebhook')
                : t('logs.emptyUnrouted')}
          </EmptyHint>
        ) : null}

        {!active.isError && rows.length > 0 ? (
          <>
            <div className="flex flex-col divide-y divide-separator-border">
              {tab === 'audit'
                ? audit.data?.rows.map((row) => {
                    const targetKey = targetTypeKey(row.targetType)
                    return (
                      <div
                        key={row.id}
                        className="flex items-center justify-between gap-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-body-regular text-text-primary">
                            {actionLabel(row.action)}
                            {row.targetId ? (
                              <span className="text-text-tertiary">
                                {' '}
                                · {row.targetId}
                              </span>
                            ) : null}
                          </p>
                          <p className="truncate text-caption-1-regular text-text-tertiary">
                            {row.actorEmail ?? t('logs.system')} ·{' '}
                            {formatDateTime(row.createdAt, i18n.language)}
                          </p>
                        </div>
                        <Chip className="shrink-0" color="gray">
                          {targetKey
                            ? t(targetKey)
                            : (row.targetType ?? t('logs.system'))}
                        </Chip>
                      </div>
                    )
                  })
                : null}

              {tab === 'webhook'
                ? events.data?.rows.map((row) => {
                    const isInbound = row.summary.kind === 'inbound'
                    const title = isInbound
                      ? row.summary.subject || t('logs.noSubject')
                      : row.summary.kind === 'status' && row.summary.mailStatus
                        ? `${t('logs.webhookKindStatus')} · ${webhookMailStatusLabel(row.summary.mailStatus, t)}`
                        : row.type
                    const duration =
                      row.processedAt !== null
                        ? formatDuration(row.processedAt - row.receivedAt)
                        : null

                    return (
                      <div key={row.id} className="py-2.5">
                        <button
                          type="button"
                          onClick={() => setSelectedWebhook(row)}
                          className="flex w-full items-start justify-between gap-3 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                        >
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Chip variant="caption" color="gray">
                                {webhookKindLabel(row.summary.kind, t)}
                              </Chip>
                              <p className="truncate text-body-regular text-text-primary">
                                {title}
                              </p>
                            </div>

                            {isInbound ? (
                              <p
                                className="truncate text-caption-1-regular text-text-tertiary"
                                dir="ltr"
                              >
                                {row.summary.from ?? '—'}
                                {' → '}
                                {row.summary.to.length > 0
                                  ? row.summary.to.join(', ')
                                  : '—'}
                              </p>
                            ) : null}

                            {row.summary.kind === 'status' &&
                            row.summary.providerMessageId ? (
                              <p
                                className="truncate font-mono text-caption-1-regular text-text-tertiary"
                                dir="ltr"
                              >
                                {row.summary.providerMessageId}
                              </p>
                            ) : null}

                            <p className="text-caption-1-medium text-text-secondary">
                              {webhookOutcomeText(row, t)}
                            </p>

                            <p className="flex flex-wrap items-center gap-x-1.5 text-caption-2-regular text-text-tertiary">
                              <span>
                                {row.endpointLabel ??
                                  row.providerLabel ??
                                  row.endpointId}
                              </span>
                              <span>·</span>
                              <span>
                                {formatDateTime(row.receivedAt, i18n.language)}
                              </span>
                              {duration ? (
                                <>
                                  <span>·</span>
                                  <span>{duration}</span>
                                </>
                              ) : null}
                              {row.attempts > 1 ? (
                                <>
                                  <span>·</span>
                                  <span>
                                    {t('logs.webhookAttemptsValue', {
                                      count: row.attempts,
                                    })}
                                  </span>
                                </>
                              ) : null}
                            </p>

                            {row.error ? (
                              <p className="break-all text-caption-1-regular text-text-error-primary">
                                {row.error}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <Chip color={webhookStatusColor(row.status)}>
                              {webhookStatusLabel(row.status, t)}
                            </Chip>
                            <RiArrowRightSLine
                              className={cx(
                                'size-4 text-foreground-icon-tertiary',
                                directionalIconClass(RiArrowRightSLine),
                              )}
                              aria-hidden
                            />
                          </div>
                        </button>
                      </div>
                    )
                  })
                : null}

              {tab === 'unrouted'
                ? unrouted.data?.rows.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-body-regular text-text-primary">
                          {row.subject || t('logs.noSubject')}
                        </p>
                        <p className="truncate text-caption-1-regular text-text-tertiary">
                          {t('logs.sender')}
                          <span className="text-text-secondary">
                            {row.from}
                          </span>
                        </p>
                        <p
                          className="truncate text-caption-1-regular text-text-tertiary"
                          title={
                            row.to.length > 0 ? row.to.join(', ') : undefined
                          }
                        >
                          {t('logs.deliveryTo')}
                          <span className="text-text-secondary">
                            {row.to.length > 0
                              ? row.to.join(', ')
                              : t('logs.notRecorded')}
                          </span>
                          {' · '}
                          {formatDateTime(row.createdAt, i18n.language)}
                        </p>
                      </div>
                      <Chip className="shrink-0" color="yellow">
                        {unroutedReasonLabel(row.reason)}
                      </Chip>
                    </div>
                  ))
                : null}
            </div>

            <Pagination
              offset={offset}
              pageSize={PAGE_SIZE}
              count={rows.length}
              hasMore={active.data?.hasMore}
              onChange={setOffset}
            />
          </>
        ) : null}
      </PageSection>

      <WebhookEventDrawer
        event={selectedWebhook}
        isOpen={selectedWebhook !== null}
        onClose={() => setSelectedWebhook(null)}
      />
    </div>
  )
}
