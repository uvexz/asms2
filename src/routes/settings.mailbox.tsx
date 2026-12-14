import { useMemo, useState } from 'react'
import {
  createFileRoute,
  getRouteApi,
  useNavigate,
} from '@tanstack/react-router'
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  RiAddLine,
  RiDeleteBinLine,
  RiDownloadLine,
  RiFileCopyLine,
  RiMailOpenLine,
  RiRefreshLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { IconButton } from '#/components/base/buttons/icon-button'
import { Chip } from '#/components/base/badges/chip'
import { Counter } from '#/components/base/badges/counter'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { ConfirmDeleteDialog } from '#/components/application/ui/confirm-delete-dialog'
import {
  EmptyHint,
  PageSection,
} from '#/components/application/ui/page-section'
import { CreateMailboxModal } from '#/components/mail/create-mailbox-modal'
import { requestMailRefresh } from '#/components/mail/refresh-bus'
import {
  formatDateTime,
  mailboxesInfiniteQuery,
  remainingLabel,
  removeMailboxFromCaches,
  unwrap,
} from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { listUncertainSendsFn, removeMailboxFn } from '#/server/fns/mail'
import type { MailboxView } from '#/server/mail/mailbox'
import { pageHead } from '#/lib/page-title'

const rootApi = getRouteApi('__root__')

function formatTtl(minutes: number): string {
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
}

export const Route = createFileRoute('/settings/mailbox')({
  head: pageHead('邮箱管理 · 个人设置'),
  component: MailboxSettingsPage,
})

async function copyAddress(address: string) {
  try {
    await navigator.clipboard.writeText(address)
    toast.success('地址已复制')
  } catch {
    toast.error('复制失败，请手动复制')
  }
}

function statusText(item: MailboxView) {
  if (item.kind === 'permanent') return null
  if (item.retained) return '已永久保留'
  if (item.status === 'expired') return '已失效'
  return remainingLabel(item.expiresAt)
}

function MailboxSettingsPage() {
  const { site } = rootApi.useLoaderData()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(mailboxesInfiniteQuery())
  const uncertainQuery = useQuery({
    queryKey: queryKeys.uncertainSends,
    queryFn: async () => unwrap(await listUncertainSendsFn()),
    staleTime: 30_000,
  })
  const [createOpen, setCreateOpen] = useState(false)
  const [deleting, setDeleting] = useState<MailboxView | null>(null)
  const [exportingId, setExportingId] = useState<string | null>(null)

  const mailboxes = useMemo(() => {
    const seen = new Set<string>()
    const result: MailboxView[] = []
    for (const page of query.data?.pages ?? []) {
      for (const item of page) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        result.push(item)
      }
    }
    return result
  }, [query.data])

  const permanent = mailboxes.filter((item) => item.kind === 'permanent')
  const temp = mailboxes.filter((item) => item.kind === 'temp')

  async function remove() {
    if (!deleting) return
    const result = await removeMailboxFn({ data: { id: deleting.id } })
    if (!result.ok) {
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    toast.success('邮箱已删除')
    removeMailboxFromCaches(queryClient, deleting.id)
    setDeleting(null)
    void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
    requestMailRefresh()
  }

  async function exportMbox(item: MailboxView) {
    if (exportingId) return
    setExportingId(item.id)
    try {
      const response = await fetch(
        `/api/mailboxes/${encodeURIComponent(item.id)}/export?format=mbox`,
      )
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { message?: string }
        } | null
        throw new Error(payload?.error?.message ?? '导出失败')
      }
      const blob = await response.blob()
      const disposition = response.headers.get('content-disposition') ?? ''
      const utf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
      const ascii = disposition.match(/filename="?([^";]+)"?/i)?.[1]
      const filename = utf8
        ? decodeURIComponent(utf8)
        : ascii || `${item.address}-export.mbox`
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      anchor.click()
      URL.revokeObjectURL(url)
      toast.success('邮箱已导出')
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : '导出失败，请稍后重试',
      )
    } finally {
      setExportingId(null)
    }
  }

  function renderList(items: MailboxView[], empty: string) {
    if (query.isSuccess && items.length === 0) {
      return <EmptyHint>{empty}</EmptyHint>
    }
    return (
      <div className="flex flex-col gap-2">
        {items.map((item) => {
          const status = statusText(item)
          const expired = item.status === 'expired'
          return (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    dir="ltr"
                    className={
                      expired
                        ? 'truncate text-body-medium text-text-tertiary line-through'
                        : 'truncate text-body-medium text-text-primary'
                    }
                  >
                    {item.address}
                  </span>
                  {status ? <Chip color="gray">{status}</Chip> : null}
                  {item.unreadCount > 0 ? (
                    <Counter color="primary">{item.unreadCount}</Counter>
                  ) : null}
                </div>
                <span className="text-caption-1-regular text-text-tertiary">
                  {item.displayName ? `${item.displayName} · ` : ''}创建于{' '}
                  {formatDateTime(item.createdAt)}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <IconButton
                  size="small"
                  icon={RiFileCopyLine}
                  aria-label={`复制 ${item.address}`}
                  onClick={() => void copyAddress(item.address)}
                />
                <IconButton
                  size="small"
                  icon={RiMailOpenLine}
                  aria-label={`查看 ${item.address} 的邮件`}
                  onClick={() =>
                    void navigate({
                      to: '/mail',
                      search: { folder: 'inbox', mailboxId: item.id },
                    })
                  }
                />
                <IconButton
                  size="small"
                  icon={RiDownloadLine}
                  aria-label={`导出 ${item.address} 的 MBOX`}
                  aria-busy={exportingId === item.id}
                  disabled={Boolean(exportingId)}
                  onClick={() => void exportMbox(item)}
                />
                <IconButton
                  size="small"
                  icon={RiDeleteBinLine}
                  aria-label={`删除 ${item.address}`}
                  onClick={() => setDeleting(item)}
                />
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-title-2-medium text-text-primary">邮箱管理</h2>
          <p className="mt-1 text-body-regular text-text-secondary">
            统一查看、复制、删除你名下的主邮箱与别名邮箱。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="small"
            variant="secondary"
            leadingIcon={RiRefreshLine}
            onClick={() => void query.refetch()}
          >
            刷新
          </Button>
          <Button
            size="small"
            leadingIcon={RiAddLine}
            onClick={() => setCreateOpen(true)}
          >
            新建邮箱
          </Button>
        </div>
      </div>

      {query.isLoading ? (
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> 加载中…
        </div>
      ) : null}

      {query.isError ? (
        <ErrorState
          compact
          title="读取邮箱失败"
          error={query.error}
          onRetry={() => void query.refetch()}
          className="py-4"
        />
      ) : null}

      {uncertainQuery.data && uncertainQuery.data.length > 0 ? (
        <PageSection
          title={`待确认的发件（${uncertainQuery.data.length}）`}
          description="网络或服务商超时导致结果未知。系统不会自动重发；请先核对服务商后台，确认未送达后再重新发送。"
        >
          <div className="flex flex-col gap-2">
            {uncertainQuery.data.map((item) => (
              <div
                key={item.requestId}
                className="flex flex-col gap-1 rounded-xl border border-border-button-default px-3 py-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-body-medium text-text-primary">
                    {item.subject || '（无主题）'}
                  </span>
                  <time className="text-caption-1-regular text-text-tertiary">
                    {formatDateTime(item.updatedAt)}
                  </time>
                </div>
                <p className="break-all text-caption-1-regular text-text-secondary">
                  {item.mailboxAddress} → {item.to.join(', ') || '（无收件人）'}
                </p>
                {item.error ? (
                  <p className="break-all text-caption-1-regular text-text-error-primary">
                    {item.error}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </PageSection>
      ) : null}

      <PageSection
        title={`主邮箱（${permanent.length}）`}
        description="永久有效，可正常收发"
      >
        {renderList(permanent, '还没有主邮箱')}
      </PageSection>

      <PageSection
        title={`别名邮箱（${temp.length}）`}
        description={`创建后 ${formatTtl(site.tempTtlMinutes)} 内收到任意邮件即永久保留，否则自动失效`}
      >
        {renderList(temp, '还没有别名邮箱')}
      </PageSection>

      {query.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            size="small"
            variant="secondary"
            onClick={() => void query.fetchNextPage()}
            disabled={query.isFetchingNextPage}
          >
            {query.isFetchingNextPage ? '加载中…' : '加载更多邮箱'}
          </Button>
        </div>
      ) : null}

      <CreateMailboxModal isOpen={createOpen} onOpenChange={setCreateOpen} />

      <ConfirmDeleteDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title="删除邮箱"
        description={
          deleting
            ? `确定删除「${deleting.address}」吗？删除后将无法再查看该邮箱中的邮件或继续收信，且该地址在冷却期内不能被重新注册。`
            : ''
        }
        pendingLabel="删除中…"
        onConfirm={remove}
      />
    </div>
  )
}
