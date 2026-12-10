import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'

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
import { queryKeys } from '#/lib/query-keys'

export const Route = createFileRoute('/admin/logs')({
  head: () => ({ meta: [{ title: '系统日志 · 管理后台' }] }),
  component: AdminLogs,
})

const AUDIT_ACTION_LABELS: Record<string, string> = {
  'webhook.create': '创建 Webhook',
  'webhook.update': '修改 Webhook',
  'webhook.delete': '删除 Webhook',
  'level.create': '创建等级',
  'level.update': '修改等级',
  'level.set_default': '设为默认等级',
  'level.delete': '删除等级',
  'upgrade_code.create': '创建升级码',
  'upgrade_code.update': '修改升级码',
  'upgrade_code.delete': '删除升级码',
  'site.update': '修改站点配置',
  'provider.create': '创建服务商',
  'provider.update': '修改服务商',
  'provider.delete': '删除服务商',
  'domain.create': '添加域名',
  'domain.verify': '验证域名',
  'domain.update': '修改域名',
  'domain.delete': '删除域名',
  'mailbox.status': '修改邮箱状态',
  'mailbox.delete': '删除邮箱',
  'user.update': '修改用户',
  'user.revoke_sessions': '强制用户下线',
  'login_method.create': '添加登录方式',
  'login_method.update': '修改登录方式',
  'login_method.delete': '删除登录方式',
}

const TARGET_TYPE_LABELS: Record<string, string> = {
  auth_provider: '登录方式',
  domain: '域名',
  level_upgrade_code: '升级码',
  mailbox: '邮箱',
  provider: '服务商',
  site: '站点',
  user: '用户',
  user_level: '等级',
  webhook: 'Webhook',
}

const WEBHOOK_STATUS_LABELS: Record<string, string> = {
  processed: '已处理',
  failed: '失败',
  ignored: '已忽略',
  received: '处理中',
}

const UNROUTED_REASON_LABELS: Record<string, string> = {
  unknown: '找不到邮箱',
  expired: '临时邮箱已失效',
  domain_disabled: '域名已停收',
  mailbox_disabled: '邮箱已停用',
  account_disabled: '账号不可用',
  provider_mismatch: '服务商不匹配',
  blocked: '发件人已拉黑',
}

function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action
}

function targetTypeLabel(type: string | null): string {
  if (!type) return '系统'
  return TARGET_TYPE_LABELS[type] ?? type
}

function webhookStatusLabel(status: string): string {
  return WEBHOOK_STATUS_LABELS[status] ?? status
}

function unroutedReasonLabel(reason: string): string {
  return UNROUTED_REASON_LABELS[reason] ?? reason
}

const PAGE_SIZE = 50

type Tab = 'audit' | 'webhook' | 'unrouted'

function AdminLogs() {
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
        title="系统日志"
        description="查看管理员操作审计、收发回调事件记录，以及未能投递成功的来信排查日志"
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
            aria-label="日志类型"
          >
            <SegmentedControlItem id="audit">审计</SegmentedControlItem>
            <SegmentedControlItem id="webhook">Webhook</SegmentedControlItem>
            <SegmentedControlItem id="unrouted">未投递</SegmentedControlItem>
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
            title="日志加载失败"
            onRetry={() => void active.refetch()}
          />
        ) : null}

        {!active.isLoading && !active.isError && rows.length === 0 ? (
          <EmptyHint>
            {tab === 'audit'
              ? '暂无管理操作记录'
              : tab === 'webhook'
                ? '暂无回调事件记录'
                : '暂无未投递的来信记录'}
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
                          {auditActionLabel(row.action)}
                          {row.targetId ? (
                            <span className="text-text-tertiary">
                              {' '}
                              · {row.targetId}
                            </span>
                          ) : null}
                        </p>
                        <p className="truncate text-caption-1-regular text-text-tertiary">
                          {row.actorEmail ?? '系统'} ·{' '}
                          {formatDateTime(row.createdAt)}
                        </p>
                      </div>
                      <Chip className="shrink-0" color="gray">
                        {targetTypeLabel(row.targetType)}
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
                          {formatDateTime(row.receivedAt)}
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
                        {webhookStatusLabel(row.status)}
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
                          {row.subject || '(无主题)'}
                        </p>
                        <p className="truncate text-caption-1-regular text-text-tertiary">
                          发件：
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
                          拟投递：
                          <span className="text-text-secondary">
                            {row.to.length > 0 ? row.to.join(', ') : '未记录'}
                          </span>
                          {' · '}
                          {formatDateTime(row.createdAt)}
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
    </div>
  )
}
