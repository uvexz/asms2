import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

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
  adminListAuditFn,
  adminListUnroutedFn,
  adminListWebhookEventsFn,
} from '#/server/fns/admin'
import { formatDateTime, unwrap } from '#/lib/api'
import { auditActionKey } from '#/lib/audit-labels'
import { queryKeys } from '#/lib/query-keys'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/logs')({
  head: pageHead('admin:logs.pageTitle'),
  component: AdminLogs,
})

const TARGET_TYPE_KEYS: Record<string, string> = {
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

const WEBHOOK_STATUS_KEYS: Record<string, string> = {
  processed: 'logs.webhookProcessed',
  failed: 'logs.webhookFailed',
  ignored: 'logs.webhookIgnored',
  received: 'logs.webhookReceived',
}

const UNROUTED_REASON_KEYS: Record<string, string> = {
  unknown: 'logs.reasonUnknown',
  expired: 'logs.reasonExpired',
  domain_disabled: 'logs.reasonDomainDisabled',
  mailbox_disabled: 'logs.reasonMailboxDisabled',
  account_disabled: 'logs.reasonAccountDisabled',
  provider_mismatch: 'logs.reasonProviderMismatch',
  blocked: 'logs.reasonBlocked',
  spam: 'logs.reasonSpam',
}

function targetTypeKey(type: string | null): string | null {
  return type ? (TARGET_TYPE_KEYS[type] ?? null) : null
}

const PAGE_SIZE = 50

type Tab = 'audit' | 'webhook' | 'unrouted'

function AdminLogs() {
  const { t, i18n } = useTranslation('admin')
  const [tab, setTab] = useState<Tab>('audit')
  const [offset, setOffset] = useState(0)

  const audit = useQuery({
    queryKey: queryKeys.admin.audit(offset),
    queryFn: async () =>
      unwrap(await adminListAuditFn({ data: { limit: PAGE_SIZE, offset } })),
    enabled: tab === 'audit',
    staleTime: 5_000,
  })
  const events = useQuery({
    queryKey: queryKeys.admin.webhookEvents(offset),
    queryFn: async () =>
      unwrap(
        await adminListWebhookEventsFn({ data: { limit: PAGE_SIZE, offset } }),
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
                ? audit.data?.rows.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-body-regular text-text-primary">
                          {t(auditActionKey(row.action) as never)}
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
                        {targetTypeKey(row.targetType)
                          ? t(targetTypeKey(row.targetType) as never)
                          : (row.targetType ?? t('logs.system'))}
                      </Chip>
                    </div>
                  ))
                : null}

              {tab === 'webhook'
                ? events.data?.rows.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-body-regular text-text-primary">
                          {row.type}
                        </p>
                        <p className="truncate text-caption-1-regular text-text-tertiary">
                          {formatDateTime(row.receivedAt, i18n.language)}
                          {row.error ? ` · ${row.error}` : ''}
                        </p>
                      </div>
                      <Chip
                        className="shrink-0"
                        color={
                          row.status === 'processed'
                            ? 'lime'
                            : row.status === 'failed'
                              ? 'rose'
                              : 'gray'
                        }
                      >
                        {WEBHOOK_STATUS_KEYS[row.status]
                          ? t(WEBHOOK_STATUS_KEYS[row.status] as never)
                          : row.status}
                      </Chip>
                    </div>
                  ))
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
                        {UNROUTED_REASON_KEYS[row.reason]
                          ? t(UNROUTED_REASON_KEYS[row.reason] as never)
                          : row.reason}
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
    </div>
  )
}
