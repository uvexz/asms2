import { useState } from 'react'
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
import { auditActionLabel } from '#/lib/audit-labels'
import { queryKeys } from '#/lib/query-keys'
import { cx } from '#/utils/cx'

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

const FILTERS: { id: ActivityFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'account', label: '账号' },
  { id: 'mailbox', label: '邮箱' },
  { id: 'mail', label: '收发' },
  { id: 'security', label: '安全' },
]

const ACTIVITY_LABELS: Record<string, string> = {
  'auth.sign_in': '登录账号',
  'mailbox.create': '创建邮箱',
  'mailbox.delete': '删除邮箱',
  'mail.send': '发送邮件',
  'mail.send_failed': '发信失败',
  'apikey.create': '创建 API Key',
  'apikey.revoke': '吊销 API Key',
  'telegram.bind': '绑定 Telegram',
  'telegram.unbind': '解绑 Telegram',
  'upgrade.redeem': '兑换升级码',
  'account.unlink': '解绑登录方式',
  'account.self_delete': '注销账号',
}

const MAILBOX_STATUS_LABELS: Record<string, string> = {
  active: '正常',
  expired: '已过期',
  disabled: '已停用',
  deleted: '已删除',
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

function activityLabel(action: string): string {
  return ACTIVITY_LABELS[action] ?? auditActionLabel(action)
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
): string | null {
  if (!detail) return null
  switch (action) {
    case 'mailbox.create':
    case 'mailbox.delete':
      return readString(detail.address)
    case 'mail.send': {
      const subject = readString(detail.subject) ?? '（无主题）'
      const to = Array.isArray(detail.to)
        ? detail.to
            .map((item) => readString(item, 320))
            .filter((item): item is string => Boolean(item))
            .slice(0, 3)
            .join('、')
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
  return (
    <Drawer
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      placement="end"
      size="lg"
      aria-label="用户日志"
    >
      <DrawerHeader
        title="用户日志"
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
          关闭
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
  const [filter, setFilter] = useState<ActivityFilter>('all')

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
        title="用户日志加载失败"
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
        {user.role === 'admin' ? <Chip color="blue">管理员</Chip> : null}
        {user.banned ? <Chip color="rose">已封禁</Chip> : null}
        <Chip variant="caption" color={user.emailVerified ? 'lime' : 'yellow'}>
          {user.emailVerified ? '邮箱已验证' : '邮箱未验证'}
        </Chip>
        {levelName ? (
          <Chip variant="caption" color="purple">
            {levelName}
          </Chip>
        ) : null}
      </div>
      <p className="text-caption-1-regular text-text-tertiary">
        注册于 {formatDateTime(user.createdAt)} · 最近活跃{' '}
        {stats.lastActiveAt ? formatDateTime(stats.lastActiveAt) : '—'}
      </p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatTile className="p-3" label="邮箱" value={stats.mailboxCount} />
        <StatTile className="p-3" label="收件" value={stats.messageInbound} />
        <StatTile className="p-3" label="发件" value={stats.messageOutbound} />
        <StatTile
          className="p-3"
          label="有效会话"
          value={stats.sessionCount}
        />
      </div>

      <section className="flex flex-col gap-2">
        <SectionTitle title="近 7 天收发" hint="收件 / 发件" />
        {usage.length === 0 ? (
          <EmptyHint>近 7 天没有收发记录</EmptyHint>
        ) : (
          <div className="grid grid-cols-7 gap-1">
            {usage.map((day) => (
              <div
                key={day.date}
                className="rounded-lg bg-background-secondary-default px-1 py-2 text-center"
                title={`${day.date}：收 ${day.received}，发 ${day.sent}`}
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
          <SectionTitle title="活动日志" />
          <SegmentedControl
            selectedKeys={[filter]}
            onSelectionChange={(keys) => {
              const next = Array.from(keys)[0]
              if (typeof next === 'string') {
                setFilter(next as ActivityFilter)
              }
            }}
            aria-label="活动类型"
          >
            {FILTERS.map((item) => (
              <SegmentedControlItem key={item.id} id={item.id}>
                {item.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>

        {filtered.length === 0 ? (
          <EmptyHint>
            {activity.length === 0
              ? '暂无活动记录。日志从现在开始记录，更早的行为可查看下方会话与邮箱。'
              : '该分类下暂无记录'}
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
              {query.isFetchingNextPage ? '加载中…' : '加载更多'}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="flex flex-col gap-2">
        <SectionTitle
          title="当前会话"
          hint={`${stats.sessionCount} 个有效会话${
            stats.sessionCount > data.sessions.length
              ? '，仅显示最近 10 个'
              : ''
          }`}
        />
        {data.sessions.length === 0 ? (
          <EmptyHint>当前没有有效会话</EmptyHint>
        ) : (
          <div className="flex flex-col divide-y divide-separator-border">
            {data.sessions.map((item) => (
              <div key={item.id} className="flex flex-col gap-0.5 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p
                    className="font-mono text-caption-1-medium text-text-primary"
                    dir="ltr"
                  >
                    {item.ipAddress ?? '未知 IP'}
                  </p>
                  <span className="text-caption-2-regular text-text-tertiary">
                    有效期至 {formatDateTime(item.expiresAt)}
                  </span>
                </div>
                <p
                  className="truncate text-caption-1-regular text-text-tertiary"
                  title={item.userAgent ?? undefined}
                  dir="ltr"
                >
                  {item.userAgent ?? '未知设备'}
                </p>
                <p className="text-caption-2-regular text-text-tertiary">
                  登录于 {formatDateTime(item.createdAt)}
                  {item.updatedAt !== item.createdAt
                    ? ` · 最近活跃 ${formatDateTime(item.updatedAt)}`
                    : ''}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <SectionTitle
          title="邮箱"
          hint={`共 ${stats.mailboxCount} 个${
            stats.mailboxCount > data.mailboxes.length
              ? '，仅显示最近 10 个'
              : ''
          }`}
        />
        {data.mailboxes.length === 0 ? (
          <EmptyHint>该用户还没有邮箱</EmptyHint>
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
                    创建于 {formatDateTime(item.createdAt)}
                    {item.lastReceivedAt
                      ? ` · 最近收信 ${formatDateTime(item.lastReceivedAt)}`
                      : ''}
                    {item.deletedAt
                      ? ` · 删除于 ${formatDateTime(item.deletedAt)}`
                      : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Chip variant="caption" color="gray">
                    {item.kind === 'temp' ? '别名' : '主'}
                  </Chip>
                  <Chip
                    variant="caption"
                    color={MAILBOX_STATUS_COLORS[item.status] ?? 'gray'}
                  >
                    {MAILBOX_STATUS_LABELS[item.status] ?? item.status}
                  </Chip>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <SectionTitle title="管理员操作" hint="最近 30 条" />
        {data.audit.length === 0 ? (
          <EmptyHint>暂无与该用户相关的审计记录</EmptyHint>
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
  const Icon = activityIcon(row.action)
  const summary = activitySummary(row.action, row.detail)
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
            {activityLabel(row.action)}
          </p>
          {failed ? (
            <Chip variant="caption" color="rose">
              失败
            </Chip>
          ) : null}
        </div>
        {summary ? (
          <p className="truncate text-caption-1-regular text-text-secondary">
            {summary}
          </p>
        ) : null}
        <p className="flex flex-wrap items-center gap-x-2 text-caption-2-regular text-text-tertiary">
          <span>{formatDateTime(row.createdAt)}</span>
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
  const summary = auditMetaSummary(row.meta)
  const isAdmin = row.direction === 'admin'

  return (
    <div className="flex flex-col gap-0.5 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <p className="text-body-regular text-text-primary">
          {auditActionLabel(row.action)}
        </p>
        <Chip variant="caption" color={isAdmin ? 'blue' : 'neutral'}>
          {isAdmin ? (row.actorRole === 'system' ? '系统' : '管理员') : '本人'}
        </Chip>
      </div>
      {summary ? (
        <p className="truncate text-caption-1-regular text-text-secondary">
          {summary}
        </p>
      ) : null}
      <p className="text-caption-2-regular text-text-tertiary">
        <span dir="ltr">{row.actorEmail ?? '系统'}</span> ·{' '}
        {formatDateTime(row.createdAt)}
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
