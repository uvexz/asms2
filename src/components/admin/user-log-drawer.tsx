import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ComponentType } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import {
  RiErrorWarningLine,
  RiHistoryLine,
  RiKey2Line,
  RiLoginBoxLine,
  RiMailAddLine,
  RiMailSendLine,
  RiShieldUserLine,
  RiTelegram2Line,
  RiVipCrownLine,
} from '@remixicon/react'

import { Chip } from '#/components/base/badges/chip'
import type { ChipColor } from '#/components/base/badges/chip'
import { Button } from '#/components/base/buttons/button'
import {
  Drawer,
  DrawerBody,
  DrawerFooter,
  DrawerHeader,
} from '#/components/base/drawer/drawer'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '#/components/base/segmented-control/segmented-control'
import { Spinner } from '#/components/base/spinner/spinner'
import { ErrorState } from '#/components/application/errors/error-state'
import { EmptyHint, StatTile } from '#/components/admin/ui'
import { adminGetUserLogFn } from '#/server/fns/admin'
import { formatDateTime, unwrap } from '#/lib/api'
import { auditActionKey } from '#/lib/audit-labels'
import { queryKeys } from '#/lib/query-keys'
import { cx } from '#/utils/cx'
import type { Translate, TranslationKey } from '#/i18n/types'

const LOG_PAGE_SIZE = 50

async function loadUserLog(id: string, offset: number) {
  return unwrap(
    await adminGetUserLogFn({
      data: { id, limit: LOG_PAGE_SIZE, offset },
    }),
  )
}

type UserLogData = Awaited<ReturnType<typeof loadUserLog>>
type ActivityRow = UserLogData['activity'][number]
type AuditRow = UserLogData['audit'][number]

type IconComponent = ComponentType<{
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
}>
type ActivityFilter = 'all' | 'account' | 'mailbox' | 'mail' | 'security'

const FILTERS: { id: ActivityFilter; labelKey: TranslationKey<'admin'> }[] = [
  { id: 'all', labelKey: 'userLog.filterAll' },
  { id: 'account', labelKey: 'userLog.filterAccount' },
  { id: 'mailbox', labelKey: 'userLog.filterMailbox' },
  { id: 'mail', labelKey: 'userLog.filterMail' },
  { id: 'security', labelKey: 'userLog.filterSecurity' },
]

const ACTIVITY_KEYS: Partial<Record<string, TranslationKey<'admin'>>> = {
  'auth.sign_in': 'userLog.activitySignIn',
  'mailbox.create': 'userLog.activityMailboxCreate',
  'mailbox.delete': 'userLog.activityMailboxDelete',
  'mail.send': 'userLog.activityMailSend',
  'mail.send_failed': 'userLog.activityMailSendFailed',
  'apikey.create': 'userLog.activityApikeyCreate',
  'apikey.revoke': 'userLog.activityApikeyRevoke',
  'telegram.bind': 'userLog.activityTelegramBind',
  'telegram.unbind': 'userLog.activityTelegramUnbind',
  'upgrade.redeem': 'userLog.activityUpgradeRedeem',
  'account.unlink': 'userLog.activityAccountUnlink',
  'account.self_delete': 'userLog.activityAccountSelfDelete',
}

const MAILBOX_STATUS_KEYS: Partial<
  Record<string, TranslationKey<'admin'>>
> = {
  active: 'userLog.statusActive',
  expired: 'userLog.statusExpired',
  disabled: 'userLog.statusDisabled',
  deleted: 'userLog.statusDeleted',
}

const MAILBOX_STATUS_COLORS: Record<string, ChipColor> = {
  active: 'lime',
  expired: 'yellow',
  disabled: 'rose',
  deleted: 'gray',
}

function activityCategory(action: string): Exclude<ActivityFilter, 'all'> {
  if (action.startsWith('mailbox.')) return 'mailbox'
  if (action.startsWith('mail.')) return 'mail'
  if (action.startsWith('apikey.') || action.startsWith('telegram.')) {
    return 'security'
  }
  return 'account'
}

function activityLabel(
  action: string,
  t: Translate<'admin'>,
): string {
  const key = ACTIVITY_KEYS[action] ?? auditActionKey(action)
  return key ? String(t(key)) : action
}

function activityIcon(action: string): IconComponent {
  if (action === 'auth.sign_in') return RiLoginBoxLine
  if (action.startsWith('mailbox.')) return RiMailAddLine
  if (action === 'mail.send') return RiMailSendLine
  if (action === 'mail.send_failed') return RiErrorWarningLine
  if (action.startsWith('apikey.')) return RiKey2Line
  if (action.startsWith('telegram.')) return RiTelegram2Line
  if (action.startsWith('upgrade.')) return RiVipCrownLine
  if (action.startsWith('account.')) return RiShieldUserLine
  return RiHistoryLine
}

function readString(value: unknown, max = 160): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : null
}

/** 活动的副标题：只展示排查需要的标识，不展开原始 JSON */
function activitySummary(
  action: string,
  detail: Record<string, unknown> | null,
  t: Translate<'admin'>,
): string | null {
  if (!detail) return null
  switch (action) {
    case 'mailbox.create':
    case 'mailbox.delete':
      return readString(detail.address)
    case 'mail.send': {
      const subject = readString(detail.subject) ?? t('userLog.noSubject')
      const to = Array.isArray(detail.to)
        ? detail.to
            .map((item) => readString(item, 320))
            .filter((item): item is string => Boolean(item))
            .slice(0, 3)
            .join(t('userLog.listSeparator'))
        : ''
      return to ? `${subject} → ${to}` : subject
    }
    case 'mail.send_failed': {
      const subject = readString(detail.subject)
      const error = readString(detail.error)
      return [subject, error].filter(Boolean).join(' · ') || null
    }
    case 'apikey.create':
    case 'apikey.revoke':
      return readString(detail.name)
    case 'telegram.bind': {
      const username = readString(detail.username)
      return username ? `@${username}` : readString(detail.chatId)
    }
    case 'telegram.unbind':
      return readString(detail.chatId) ?? readString(detail.linkId)
    case 'upgrade.redeem':
      return readString(detail.levelName)
    case 'account.unlink':
      return readString(detail.providerId)
    default:
      return null
  }
}

/** 审计 meta 只有排查价值，取前几个标量字段，不渲染嵌套对象 */
function auditMetaSummary(meta: Record<string, unknown> | null): string | null {
  if (!meta) return null
  const parts: string[] = []
  for (const [key, value] of Object.entries(meta)) {
    if (parts.length >= 4) break
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      parts.push(`${key}=${String(value).slice(0, 60)}`)
    }
  }
  return parts.join(' · ') || null
}

function readableAddress(address: string): string {
  return address.replace(/#[^#]+$/, '')
}

export function UserLogDrawer({
  user,
  isOpen,
  onClose,
}: {
  user: { id: string; name: string; email: string; levelName?: string } | null
  isOpen: boolean
  onClose: () => void
}) {
  const { t } = useTranslation('admin')
  return (
    <Drawer
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      placement="end"
      size="lg"
      aria-label={t('userLog.drawerTitle')}
    >
      <DrawerHeader
        title={t('userLog.drawerTitle')}
        description={
          user?.email ? <span dir="ltr">{user.email}</span> : undefined
        }
      />
      <DrawerBody>
        {user ? (
          <UserLogContent
            key={user.id}
            userId={user.id}
            name={user.name}
            levelName={user.levelName}
          />
        ) : null}
      </DrawerBody>
      <DrawerFooter>
        <Button variant="secondary" onClick={onClose}>
          {t('userLog.close')}
        </Button>
      </DrawerFooter>
    </Drawer>
  )
}

function UserLogContent({
  userId,
  name,
  levelName,
}: {
  userId: string
  name: string
  levelName?: string
}) {
  const { t, i18n } = useTranslation('admin')
  const [filter, setFilter] = useState<ActivityFilter>('all')

  function mailboxStatusLabel(status: string) {
    const key = MAILBOX_STATUS_KEYS[status]
    return key ? t(key) : status
  }

  const query = useInfiniteQuery({
    queryKey: [...queryKeys.admin.users.log(userId), 'pages'],
    queryFn: async ({ pageParam }) => loadUserLog(userId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, all) =>
      last.hasMore ? all.length * LOG_PAGE_SIZE : undefined,
    staleTime: 5_000,
  })

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="size-5" />
      </div>
    )
  }

  if (query.isError) {
    return (
      <ErrorState
        error={query.error}
        title={t('userLog.loadFailed')}
        onRetry={() => void query.refetch()}
      />
    )
  }

  const pages = query.data?.pages ?? []
  const data = pages.at(-1)
  const activity = pages.flatMap((page) => page.activity)
  if (!data) return null

  const { stats, user } = data
  const filtered =
    filter === 'all'
      ? activity
      : activity.filter((row) => activityCategory(row.action) === filter)
  const usage = [...data.dailyUsage].reverse()

  return (
    <div className="flex flex-col gap-6 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-title-3-medium text-text-primary">{name}</span>
        {user.role === 'admin' ? <Chip color="blue">{t('userLog.admin')}</Chip> : null}
        {user.banned ? <Chip color="rose">{t('userLog.banned')}</Chip> : null}
        <Chip variant="caption" color={user.emailVerified ? 'lime' : 'yellow'}>
          {user.emailVerified ? t('userLog.verified') : t('userLog.unverified')}
        </Chip>
        {levelName ? (
          <Chip variant="caption" color="purple">
            {levelName}
          </Chip>
        ) : null}
      </div>
      <p className="text-caption-1-regular text-text-tertiary">
        {t('userLog.registered', {
          time: formatDateTime(user.createdAt, i18n.language),
          active: stats.lastActiveAt
            ? formatDateTime(stats.lastActiveAt, i18n.language)
            : '—',
        })}
      </p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatTile
          className="p-3"
          label={t('userLog.statMailboxes')}
          value={stats.mailboxCount}
        />
        <StatTile
          className="p-3"
          label={t('userLog.statInbound')}
          value={stats.messageInbound}
        />
        <StatTile
          className="p-3"
          label={t('userLog.statOutbound')}
          value={stats.messageOutbound}
        />
        <StatTile
          className="p-3"
          label={t('userLog.statSessions')}
          value={stats.sessionCount}
        />
      </div>

      <section className="flex flex-col gap-2">
        <SectionTitle
          title={t('userLog.usageTitle')}
          hint={t('userLog.usageHint')}
        />
        {usage.length === 0 ? (
          <EmptyHint>{t('userLog.noUsage')}</EmptyHint>
        ) : (
          <div className="grid grid-cols-7 gap-1">
            {usage.map((day) => (
              <div
                key={day.date}
                className="rounded-lg bg-background-secondary-default px-1 py-2 text-center"
                title={t('userLog.usageTooltip', {
                  date: day.date,
                  received: day.received,
                  sent: day.sent,
                })}
              >
                <p className="text-caption-2-regular text-text-tertiary">
                  {day.date.slice(5)}
                </p>
                <p className="mt-1 text-caption-1-medium tabular-nums text-text-primary">
                  {day.received}/{day.sent}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle title={t('userLog.activityTitle')} />
          <SegmentedControl
            selectedKeys={[filter]}
            onSelectionChange={(keys) => {
              const next = Array.from(keys)[0]
              if (typeof next === 'string') {
                setFilter(next as ActivityFilter)
              }
            }}
            aria-label={t('userLog.activityTitle')}
          >
            {FILTERS.map((item) => (
              <SegmentedControlItem key={item.id} id={item.id}>
                {t(item.labelKey)}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>

        {filtered.length === 0 ? (
          <EmptyHint>
            {activity.length === 0
              ? t('userLog.activityEmpty')
              : t('userLog.categoryEmpty')}
          </EmptyHint>
        ) : (
          <div className="flex flex-col divide-y divide-separator-border">
            {filtered.map((row) => (
              <ActivityItem key={row.id} row={row} />
            ))}
          </div>
        )}

        {data.hasMore ? (
          <div className="flex justify-center pt-1">
            <Button
              variant="secondary"
              size="small"
              onClick={() => void query.fetchNextPage()}
              disabled={query.isFetchingNextPage}
            >
              {query.isFetchingNextPage ? t('userLog.loadingMore') : t('userLog.loadMore')}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="flex flex-col gap-2">
        <SectionTitle
          title={t('userLog.sessionsTitle')}
          hint={t(
            stats.sessionCount > data.sessions.length
              ? 'userLog.sessionsHintLimited'
              : 'userLog.sessionsHint',
            { count: stats.sessionCount },
          )}
        />
        {data.sessions.length === 0 ? (
          <EmptyHint>{t('userLog.noSessions')}</EmptyHint>
        ) : (
          <div className="flex flex-col divide-y divide-separator-border">
            {data.sessions.map((item) => (
              <div key={item.id} className="flex flex-col gap-0.5 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p
                    className="font-mono text-caption-1-medium text-text-primary"
                    dir="ltr"
                  >
                    {item.ipAddress ?? t('userLog.unknownIp')}
                  </p>
                  <span className="text-caption-2-regular text-text-tertiary">
                    {t('userLog.expiresAt', {
                      time: formatDateTime(item.expiresAt, i18n.language),
                    })}
                  </span>
                </div>
                <p
                  className="truncate text-caption-1-regular text-text-tertiary"
                  title={item.userAgent ?? undefined}
                  dir="ltr"
                >
                  {item.userAgent ?? t('userLog.unknownDevice')}
                </p>
                <p className="text-caption-2-regular text-text-tertiary">
                  {t('userLog.signedInAt', {
                    time: formatDateTime(item.createdAt, i18n.language),
                  })}
                  {item.updatedAt !== item.createdAt
                    ? ` · ${t('userLog.lastActiveAt', {
                        time: formatDateTime(item.updatedAt, i18n.language),
                      })}`
                    : ''}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <SectionTitle
          title={t('userLog.mailboxesTitle')}
          hint={t(
            stats.mailboxCount > data.mailboxes.length
              ? 'userLog.mailboxesHintLimited'
              : 'userLog.mailboxesHint',
            { count: stats.mailboxCount },
          )}
        />
        {data.mailboxes.length === 0 ? (
          <EmptyHint>{t('userLog.noMailboxes')}</EmptyHint>
        ) : (
          <div className="flex flex-col divide-y divide-separator-border">
            {data.mailboxes.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div className="min-w-0">
                  <p
                    className="truncate text-body-regular text-text-primary"
                    dir="ltr"
                  >
                    {readableAddress(item.address)}
                  </p>
                  <p className="text-caption-2-regular text-text-tertiary">
                    {t('userLog.createdAt', {
                      time: formatDateTime(item.createdAt, i18n.language),
                    })}
                    {item.lastReceivedAt
                      ? ` · ${t('userLog.lastReceivedAt', {
                          time: formatDateTime(
                            item.lastReceivedAt,
                            i18n.language,
                          ),
                        })}`
                      : ''}
                    {item.deletedAt
                      ? ` · ${t('userLog.deletedAt', {
                          time: formatDateTime(item.deletedAt, i18n.language),
                        })}`
                      : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Chip variant="caption" color="gray">
                    {item.kind === 'temp'
                      ? t('userLog.kindAlias')
                      : t('userLog.kindPermanent')}
                  </Chip>
                  <Chip
                    variant="caption"
                    color={MAILBOX_STATUS_COLORS[item.status] ?? 'gray'}
                  >
                    {mailboxStatusLabel(item.status)}
                  </Chip>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <SectionTitle
          title={t('userLog.auditTitle')}
          hint={t('userLog.auditHint')}
        />
        {data.audit.length === 0 ? (
          <EmptyHint>{t('userLog.noAudit')}</EmptyHint>
        ) : (
          <div className="flex flex-col divide-y divide-separator-border">
            {data.audit.map((row) => (
              <AuditItem key={row.id} row={row} />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-2">
      <h3 className="text-title-3-medium text-text-primary">{title}</h3>
      {hint ? (
        <span className="text-caption-1-regular text-text-tertiary">
          {hint}
        </span>
      ) : null}
    </div>
  )
}

function ActivityItem({ row }: { row: ActivityRow }) {
  const { t, i18n } = useTranslation('admin')
  const Icon = activityIcon(row.action)
  const summary = activitySummary(row.action, row.detail, t)
  const failed = row.action.endsWith('_failed')

  return (
    <div className="flex gap-3 py-2">
      <span
        className={cx(
          'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full',
          failed
            ? 'bg-notification-error-background text-notification-error-foreground'
            : 'bg-background-secondary-default text-foreground-icon-secondary',
        )}
      >
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="text-body-regular text-text-primary">
            {activityLabel(row.action, t)}
          </p>
          {failed ? (
            <Chip variant="caption" color="rose">
              {t('userLog.failed')}
            </Chip>
          ) : null}
        </div>
        {summary ? (
          <p className="truncate text-caption-1-regular text-text-secondary">
            {summary}
          </p>
        ) : null}
        <p className="flex flex-wrap items-center gap-x-2 text-caption-2-regular text-text-tertiary">
          <span>{formatDateTime(row.createdAt, i18n.language)}</span>
          {row.ip ? (
            <span className="font-mono" dir="ltr">
              {row.ip}
            </span>
          ) : null}
          {row.userAgent ? (
            <span className="max-w-full truncate" title={row.userAgent}>
              {row.userAgent}
            </span>
          ) : null}
        </p>
      </div>
    </div>
  )
}

function AuditItem({ row }: { row: AuditRow }) {
  const { t, i18n } = useTranslation('admin')
  const summary = auditMetaSummary(row.meta)
  const isAdmin = row.direction === 'admin'
  const actionKey = auditActionKey(row.action)

  return (
    <div className="flex flex-col gap-0.5 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <p className="text-body-regular text-text-primary">
          {actionKey ? t(actionKey) : row.action}
        </p>
        <Chip variant="caption" color={isAdmin ? 'blue' : 'neutral'}>
          {isAdmin
            ? row.actorRole === 'system'
              ? t('userLog.system')
              : t('userLog.admin')
            : t('userLog.self')}
        </Chip>
      </div>
      {summary ? (
        <p className="truncate text-caption-1-regular text-text-secondary">
          {summary}
        </p>
      ) : null}
      <p className="text-caption-2-regular text-text-tertiary">
        <span dir="ltr">{row.actorEmail ?? t('userLog.system')}</span> ·{' '}
        {formatDateTime(row.createdAt, i18n.language)}
        {row.ip ? (
          <>
            {' · '}
            <span className="font-mono" dir="ltr">
              {row.ip}
            </span>
          </>
        ) : null}
      </p>
    </div>
  )
}
