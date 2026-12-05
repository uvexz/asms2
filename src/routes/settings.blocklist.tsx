import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RiAddLine, RiForbidLine, RiRefreshLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { AlertDialog } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { EmptyHint, PageSection } from '#/components/admin/ui'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import {
  addBlockEntryFn,
  listBlockEntriesFn,
  removeBlockEntryFn,
} from '#/server/fns/mail'
import type { BlockEntryView } from '#/server/mail/blocklist'

type BlockKind = 'address' | 'domain'

export const Route = createFileRoute('/settings/blocklist')({
  head: () => ({ meta: [{ title: '黑名单 · 个人设置' }] }),
  component: BlocklistPage,
})

function labelOf(entry: BlockEntryView) {
  return entry.kind === 'domain' ? `@${entry.value}` : entry.value
}

function BlocklistPage() {
  const queryClient = useQueryClient()
  const [kind, setKind] = useState<BlockKind>('address')
  const [value, setValue] = useState('')
  const [removing, setRemoving] = useState<BlockEntryView | null>(null)

  const query = useQuery({
    queryKey: queryKeys.blocklist,
    queryFn: async () => unwrap(await listBlockEntriesFn()),
    staleTime: 10_000,
  })

  const addMutation = useMutation({
    mutationFn: async (input: { kind: BlockKind; value: string }) =>
      unwrap(await addBlockEntryFn({ data: input })),
    onSuccess: (result) => {
      setValue('')
      toast.success(
        !result.created
          ? `${labelOf(result.entry)} 已在黑名单中`
          : result.trashedCount > 0
            ? `已拉黑 ${labelOf(result.entry)}，${result.trashedCount} 封邮件移入回收站`
            : `已拉黑 ${labelOf(result.entry)}`,
      )
      void queryClient.invalidateQueries({ queryKey: queryKeys.blocklist })
      // 存量邮件进了回收站：侧栏未读数与邮件列表都要重新取
      void queryClient.invalidateQueries({ queryKey: queryKeys.mailboxes })
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages.all })
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const removeMutation = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await removeBlockEntryFn({ data: { id } })),
  })

  function submit() {
    const trimmed = value.trim()
    if (!trimmed) {
      toast.error(
        kind === 'domain' ? '请填写要拉黑的域名' : '请填写要拉黑的邮箱地址',
      )
      return
    }
    addMutation.mutate({ kind, value: trimmed })
  }

  async function remove(entry: BlockEntryView) {
    try {
      await removeMutation.mutateAsync(entry.id)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : '解除失败，请稍后重试',
      )
      // 抛出让确认框保持打开，用户可以直接重试
      throw error
    }
    toast.success(`已解除拉黑 ${labelOf(entry)}`)
    setRemoving(null)
    void queryClient.invalidateQueries({ queryKey: queryKeys.blocklist })
  }

  const entries = query.data ?? []

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">黑名单</h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          拉黑发件地址或整个发件域名，对你账号下的所有邮箱生效。
        </p>
      </div>

      <PageSection
        title="新增黑名单"
        description="拉黑后新邮件直接丢弃，不会进入任何文件夹；拉黑时已有的邮件会移入回收站"
      >
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label="类型"
            selectedKey={kind}
            onSelectionChange={(key) => setKind(key as BlockKind)}
            className="w-36"
          >
            <SelectItem id="address">发件地址</SelectItem>
            <SelectItem id="domain">发件域名</SelectItem>
          </Select>
          <Input
            label={kind === 'domain' ? '域名' : '邮箱地址'}
            placeholder={
              kind === 'domain' ? 'example.com' : 'spammer@example.com'
            }
            value={value}
            onChange={setValue}
            className="max-w-xs"
            inputDir="ltr"
            autoCorrect="off"
            spellCheck="false"
            hint={
              kind === 'domain'
                ? '该域名下所有地址发来的邮件都会被丢弃'
                : '只丢弃该地址发来的邮件'
            }
          />
          <Button
            leadingIcon={RiAddLine}
            onClick={submit}
            disabled={addMutation.isPending}
          >
            {addMutation.isPending ? '添加中…' : '添加'}
          </Button>
        </div>
      </PageSection>

      <PageSection
        title="已拉黑"
        description="解除后新邮件恢复接收；已移入回收站的邮件不会自动恢复，需要时请到回收站手动移回"
        actions={
          <Button
            size="small"
            variant="secondary"
            leadingIcon={RiRefreshLine}
            onClick={() => void query.refetch()}
          >
            刷新
          </Button>
        }
      >
        {query.isLoading ? (
          <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
            <Spinner className="size-4" /> 加载中…
          </div>
        ) : null}

        {query.isError ? (
          <ErrorState
            compact
            title="读取黑名单失败"
            error={query.error}
            onRetry={() => void query.refetch()}
            className="py-4"
          />
        ) : null}

        {query.isSuccess && entries.length === 0 ? (
          <EmptyHint>
            还没有拉黑任何发件人。可以在邮件详情右上角点「拉黑发件人」，或在这里手动添加。
          </EmptyHint>
        ) : null}

        {entries.length > 0 ? (
          <div className="flex flex-col gap-2">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="truncate text-body-medium text-text-primary"
                      dir="ltr"
                    >
                      {labelOf(entry)}
                    </span>
                    <Chip color="gray">
                      {entry.kind === 'domain' ? '域名' : '地址'}
                    </Chip>
                  </div>
                  <span className="text-caption-1-regular text-text-tertiary">
                    拉黑于 {formatDateTime(entry.createdAt)}
                  </span>
                </div>
                <Button
                  size="small"
                  variant="ghost"
                  aria-label={`解除拉黑 ${labelOf(entry)}`}
                  onClick={() => setRemoving(entry)}
                >
                  解除
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </PageSection>

      <AlertDialog
        isOpen={Boolean(removing)}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title="解除拉黑"
        icon={RiForbidLine}
        variant="default"
        description={
          removing
            ? `解除后，来自「${labelOf(removing)}」的新邮件会恢复接收；已移入回收站的邮件不会自动恢复。`
            : ''
        }
        confirmLabel="解除拉黑"
        cancelLabel="取消"
        pendingLabel="解除中…"
        onConfirm={async () => {
          if (removing) await remove(removing)
        }}
      />
    </div>
  )
}
