import { useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RiAddLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { EmptyHint, PageSection } from '#/components/admin/ui'
import {
  adminDeleteLevelFn,
  adminListDomainsFn,
  adminListLevelsFn,
  adminSetDefaultLevelFn,
} from '#/server/fns/admin'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'

import { LevelCard } from '#/components/admin/levels/level-card'
import { LevelEditor } from '#/components/admin/levels/level-editor'
import { emptyForm, rowToForm } from '#/components/admin/levels/level-form'
import type { LevelForm, LevelRow } from '#/components/admin/levels/level-form'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/levels')({
  head: pageHead('用户等级 · 管理后台'),
  component: AdminLevels,
})

function AdminLevels() {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<LevelForm | null>(null)
  const [deleting, setDeleting] = useState<LevelRow | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const levels = useQuery({
    queryKey: queryKeys.admin.levels,
    queryFn: async () => unwrap(await adminListLevelsFn()),
  })

  const domains = useQuery({
    queryKey: queryKeys.admin.domains,
    queryFn: async () => unwrap(await adminListDomainsFn()),
  })

  const domainOptions = useMemo(
    () => (domains.data ?? []).map((d) => ({ id: d.id, hostname: d.hostname })),
    [domains.data],
  )

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.levels })
  }

  async function setDefault(row: LevelRow) {
    setBusy(row.id)
    try {
      const result = await adminSetDefaultLevelFn({ data: { id: row.id } })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }
      toast.success(`已将「${row.name}」设为注册默认等级`)
      await refresh()
    } catch {
      toast.error('操作失败，请检查网络后重试')
    } finally {
      setBusy(null)
    }
  }

  async function remove(row: LevelRow) {
    const result = await adminDeleteLevelFn({ data: { id: row.id } })
    if (!result.ok) {
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    toast.success('等级已删除')
    setDeleting(null)
    await refresh()
  }

  const rows = levels.data ?? []

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title="用户等级"
        description="等级决定用户的邮箱数量、发件额度、是否允许发件、收发附件权限、前缀最短长度与可用域名；前缀最长固定 32 位"
        actions={
          <Button
            leadingIcon={RiAddLine}
            onClick={() => setEditing(emptyForm())}
          >
            新建等级
          </Button>
        }
      >
        {levels.isLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="size-5" />
          </div>
        ) : null}

        {levels.isError ? (
          <ErrorState
            error={levels.error}
            title="等级列表加载失败"
            onRetry={() => void levels.refetch()}
          />
        ) : null}

        {!levels.isLoading && !levels.isError && rows.length === 0 ? (
          <EmptyHint>
            还没有等级。新建一个等级并设为默认后，新用户注册即会获得。
          </EmptyHint>
        ) : null}

        <div className="flex flex-col gap-3">
          {rows.map((row) => (
            <LevelCard
              key={row.id}
              row={row}
              busy={busy === row.id}
              onEdit={() => setEditing(rowToForm(row))}
              onDelete={() => setDeleting(row)}
              onSetDefault={() => void setDefault(row)}
            />
          ))}
        </div>
      </PageSection>

      {editing ? (
        <LevelEditor
          form={editing}
          domainOptions={domainOptions}
          levelOptions={rows.map((row) => ({
            id: row.id,
            name: row.name,
            sortOrder: row.sortOrder,
          }))}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null)
            await refresh()
          }}
        />
      ) : null}

      <AlertDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title="删除等级"
        description={
          deleting
            ? `确定删除「${deleting.name}」吗？该等级仍有 ${deleting.userCount} 个用户占用时无法删除。`
            : ''
        }
        confirmLabel="删除"
        cancelLabel="取消"
        pendingLabel="删除中…"
        onConfirm={async () => {
          if (deleting) await remove(deleting)
        }}
      />
    </div>
  )
}
