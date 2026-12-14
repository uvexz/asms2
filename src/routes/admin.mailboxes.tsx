import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RiDeleteBinLine, RiSearchLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import type { ChipColor } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { AlertDialog } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { Pagination } from '#/components/application/ui/pagination'
import { ConfirmDeleteDialog } from '#/components/application/ui/confirm-delete-dialog'
import { EmptyHint, PageSection } from '#/components/admin/ui'
import {
  adminDeleteMailboxFn,
  adminListDomainsFn,
  adminListMailboxesFn,
  adminSetMailboxStatusFn,
} from '#/server/fns/admin'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import type { AdminMailboxFilters } from '#/lib/query-keys'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/mailboxes')({
  head: pageHead('邮箱管理 · 管理后台'),
  component: AdminMailboxes,
})

const PAGE_SIZE = 50

type KindFilter = AdminMailboxFilters['kind']
type StatusFilter = AdminMailboxFilters['status']
type MailboxStatus = 'active' | 'expired' | 'disabled' | 'deleted'

const STATUS_LABEL: Record<MailboxStatus, string> = {
  active: '正常',
  expired: '已过期',
  disabled: '已停用',
  deleted: '已删除',
}

const STATUS_CHIP_COLOR: Record<MailboxStatus, ChipColor> = {
  active: 'lime',
  expired: 'yellow',
  disabled: 'rose',
  deleted: 'gray',
}

/** 墓碑化后的地址形如 `user@example.com#id`，面板里只展示可读部分 */
function readableAddress(address: string) {
  return address.replace(/#[^#]+$/, '')
}

function AdminMailboxes() {
  const queryClient = useQueryClient()
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [domainId, setDomainId] = useState<string | null>(null)
  const [offset, setOffset] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<{
    id: string
    status: MailboxStatus
    address: string
  } | null>(null)
  const [deleting, setDeleting] = useState<{
    id: string
    address: string
  } | null>(null)

  const filters: AdminMailboxFilters = {
    q: search,
    kind,
    status,
    domainId,
    offset,
  }

  const query = useQuery({
    queryKey: queryKeys.admin.mailboxes.list(filters),
    queryFn: async () =>
      unwrap(
        await adminListMailboxesFn({
          data: {
            q: search || undefined,
            kind: kind === 'all' ? undefined : kind,
            status: status === 'all' ? undefined : status,
            domainId: domainId ?? undefined,
            limit: PAGE_SIZE,
            offset,
          },
        }),
      ),
    staleTime: 5_000,
  })

  const domains = useQuery({
    queryKey: queryKeys.admin.domains,
    queryFn: async () => unwrap(await adminListDomainsFn()),
    staleTime: 60_000,
  })

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.admin.mailboxes.all,
      }),
      // 删除会改变用户卡片上的邮箱数，概览也统计邮箱总数
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.users.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.overview }),
    ])
  }

  function resetPage() {
    setOffset(0)
  }

  function submitSearch() {
    resetPage()
    setSearch(q)
  }

  async function toggle(row: {
    id: string
    status: MailboxStatus
    address: string
  }) {
    if (row.status !== 'disabled') {
      setConfirming(row)
      return
    }
    await applyToggle(row)
  }

  async function applyToggle(row: {
    id: string
    status: MailboxStatus
    address: string
  }) {
    setBusyId(row.id)
    const result = await adminSetMailboxStatusFn({
      data: { id: row.id, disabled: row.status !== 'disabled' },
    })
    setBusyId(null)
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    toast.success(
      result.data.status === 'disabled' ? '邮箱已停用' : '邮箱已启用',
    )
    await refresh()
  }

  async function remove() {
    if (!deleting) return
    const result = await adminDeleteMailboxFn({ data: { id: deleting.id } })
    if (!result.ok) {
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    toast.success('邮箱已删除')
    setDeleting(null)
    await refresh()
  }

  const rows = query.data?.rows ?? []
  const total = query.data?.total ?? 0
  const filtering =
    search !== '' || kind !== 'all' || status !== 'all' || domainId !== null

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title="邮箱管理"
        description="查看本站所有邮箱。停用后该地址不再收信，用户侧不能继续使用收发；删除会墓碑化地址并进入保留期。"
        actions={
          <div className="flex items-end gap-2">
            <Input
              aria-label="搜索邮箱"
              placeholder="搜索邮箱或用户"
              className="w-full sm:w-64"
              leadingIcon={RiSearchLine}
              value={q}
              onChange={setQ}
            />
            <Button variant="secondary" size="small" onClick={submitSearch}>
              搜索
            </Button>
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <Select
            aria-label="邮箱类型"
            size="sm"
            selectedKey={kind}
            onSelectionChange={(key) => {
              if (key === null) return
              setKind(String(key) as KindFilter)
              resetPage()
            }}
          >
            <SelectItem id="all">全部类型</SelectItem>
            <SelectItem id="permanent">主邮箱</SelectItem>
            <SelectItem id="temp">别名邮箱</SelectItem>
          </Select>
          <Select
            aria-label="邮箱状态"
            size="sm"
            selectedKey={status}
            onSelectionChange={(key) => {
              if (key === null) return
              setStatus(String(key) as StatusFilter)
              resetPage()
            }}
          >
            <SelectItem id="all">全部状态</SelectItem>
            <SelectItem id="active">正常</SelectItem>
            <SelectItem id="expired">已过期</SelectItem>
            <SelectItem id="disabled">已停用</SelectItem>
            <SelectItem id="deleted">已删除</SelectItem>
          </Select>
          <Select
            aria-label="所属域名"
            size="sm"
            selectedKey={domainId ?? 'all'}
            onSelectionChange={(key) => {
              if (key === null) return
              setDomainId(String(key) === 'all' ? null : String(key))
              resetPage()
            }}
          >
            <SelectItem id="all">全部域名</SelectItem>
            {(domains.data ?? []).map((item) => (
              <SelectItem key={item.id} id={item.id} textValue={item.hostname}>
                {item.hostname}
              </SelectItem>
            ))}
          </Select>
        </div>

        {query.isLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="size-5" />
          </div>
        ) : null}

        {query.isError ? (
          <ErrorState
            error={query.error}
            title="邮箱列表加载失败"
            onRetry={() => void query.refetch()}
          />
        ) : null}

        {!query.isLoading && !query.isError && rows.length === 0 ? (
          <EmptyHint>
            {filtering ? '没有匹配的邮箱' : '本站还没有创建任何邮箱'}
          </EmptyHint>
        ) : null}

        <div className="flex flex-col gap-3">
          {rows.map((row) => {
            const address = readableAddress(row.address)
            const canToggle =
              row.status === 'active' || row.status === 'disabled'
            return (
              <div
                key={row.id}
                className="rounded-2xl border border-border-button-default p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        dir="ltr"
                        className="min-w-0 break-all font-mono text-body-medium text-text-primary"
                      >
                        {address}
                      </span>
                      <Chip color={row.kind === 'permanent' ? 'blue' : 'cyan'}>
                        {row.kind === 'permanent' ? '主邮箱' : '别名邮箱'}
                      </Chip>
                      {row.retained ? <Chip color="purple">已保留</Chip> : null}
                      <Chip color={STATUS_CHIP_COLOR[row.status]}>
                        {STATUS_LABEL[row.status]}
                      </Chip>
                      <Chip variant="caption" color="gray">
                        邮件 {row.messageCount}
                      </Chip>
                      {row.unreadCount > 0 ? (
                        <Chip variant="caption" color="blue">
                          未读 {row.unreadCount}
                        </Chip>
                      ) : null}
                      {row.displayName ? (
                        <Chip variant="caption" color="neutral">
                          {row.displayName}
                        </Chip>
                      ) : null}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption-1-regular text-text-tertiary">
                      <span className="min-w-0 break-all">
                        所有者 {row.ownerName || '未知用户'}
                        {row.ownerEmail ? (
                          <>
                            {' · '}
                            <bdi dir="ltr">{row.ownerEmail}</bdi>
                          </>
                        ) : null}
                      </span>
                      <span>域名 {row.domain || '—'}</span>
                      <span>创建于 {formatDateTime(row.createdAt)}</span>
                      <span>
                        最近收信{' '}
                        {row.lastReceivedAt
                          ? formatDateTime(row.lastReceivedAt)
                          : '—'}
                      </span>
                      {row.kind === 'temp' &&
                      !row.retained &&
                      row.expiresAt !== null ? (
                        <span
                          className={
                            row.status === 'expired'
                              ? 'text-text-error-primary'
                              : undefined
                          }
                        >
                          考察期至 {formatDateTime(row.expiresAt)}
                        </span>
                      ) : null}
                      {row.status === 'deleted' && row.deletedAt !== null ? (
                        <span>删除于 {formatDateTime(row.deletedAt)}</span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {canToggle ? (
                      <Button
                        size="small"
                        variant="secondary"
                        disabled={busyId === row.id}
                        onClick={() => void toggle(row)}
                      >
                        {row.status === 'disabled' ? '启用' : '停用'}
                      </Button>
                    ) : null}
                    {row.status !== 'deleted' ? (
                      <Button
                        size="small"
                        variant="ghost"
                        aria-label={`删除邮箱 ${address}`}
                        onClick={() => setDeleting({ id: row.id, address })}
                      >
                        <RiDeleteBinLine className="size-4" aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {rows.length > 0 ? (
          <Pagination
            offset={offset}
            pageSize={PAGE_SIZE}
            count={rows.length}
            hasMore={query.data?.hasMore}
            onChange={setOffset}
            unit="个邮箱"
            total={total}
          />
        ) : null}
      </PageSection>

      <ConfirmDeleteDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(next) => {
          if (!next) setDeleting(null)
        }}
        title="删除邮箱"
        description={
          deleting
            ? `确定删除「${deleting.address}」吗？删除后该地址立即停止收发，用户侧也会隐藏；邮件会随已删除邮箱的保留期一并清理。`
            : ''
        }
        pendingLabel="删除中…"
        onConfirm={remove}
      />
      <AlertDialog
        isOpen={Boolean(confirming)}
        onOpenChange={(open) => {
          if (!open) setConfirming(null)
        }}
        title="停用邮箱"
        description={
          confirming
            ? `确定停用「${confirming.address}」吗？停用后该邮箱立即停止收信；用户仍可查看、导出并删除该邮箱。`
            : ''
        }
        confirmLabel="停用"
        cancelLabel="取消"
        pendingLabel="处理中…"
        onConfirm={async () => {
          if (!confirming) return
          const target = confirming
          setConfirming(null)
          await applyToggle(target)
        }}
      />
    </div>
  )
}
