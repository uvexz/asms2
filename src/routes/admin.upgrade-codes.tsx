import { useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  RiAddLine,
  RiDeleteBinLine,
  RiFileCopyLine,
  RiKey2Line,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import {
  AlertDialog,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Switch } from '#/components/base/switch/switch'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { EmptyHint, PageSection } from '#/components/admin/ui'
import {
  adminCreateUpgradeCodeFn,
  adminDeleteUpgradeCodeFn,
  adminListLevelsFn,
  adminListUpgradeCodesFn,
  adminUpdateUpgradeCodeFn,
} from '#/server/fns/admin'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/upgrade-codes')({
  head: pageHead('升级码 · 管理后台'),
  component: AdminUpgradeCodes,
})

interface CodeRow {
  id: string
  code: string
  levelId: string
  levelName: string
  note: string | null
  maxUses: number | null
  usedCount: number
  startsAt: number | null
  endsAt: number | null
  enabled: boolean
  createdAt: number
}

interface CodeForm {
  levelId: string
  note: string
  maxUses: string
  startsAt: string
  endsAt: string
  code: string
}

function emptyForm(): CodeForm {
  return {
    levelId: '',
    note: '',
    maxUses: '',
    startsAt: '',
    endsAt: '',
    code: '',
  }
}

/** 展示用分段：ABCD-EFGH-IJKL-MNOP */
function formatCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1-')
}

/** `<input type="datetime-local">` 的本地时间字符串 → 毫秒时间戳；空串返回 null */
function toTimestamp(value: string): number | null {
  if (!value.trim()) return null
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

function AdminUpgradeCodes() {
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<CodeRow | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const codes = useQuery({
    queryKey: queryKeys.admin.upgradeCodes,
    queryFn: async () => unwrap(await adminListUpgradeCodesFn()),
  })

  const levels = useQuery({
    queryKey: queryKeys.admin.levels,
    queryFn: async () => unwrap(await adminListLevelsFn()),
  })

  const levelOptions = useMemo(
    () => (levels.data ?? []).map((row) => ({ id: row.id, name: row.name })),
    [levels.data],
  )

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: queryKeys.admin.upgradeCodes,
    })
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('已复制')
    } catch {
      toast.error('复制失败，请手动选择')
    }
  }

  async function toggleEnabled(row: CodeRow, enabled: boolean) {
    setBusy(row.id)
    try {
      const result = await adminUpdateUpgradeCodeFn({
        data: { id: row.id, enabled },
      })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }
      await refresh()
    } catch {
      toast.error('操作失败，请检查网络后重试')
    } finally {
      setBusy(null)
    }
  }

  async function remove(row: CodeRow) {
    const result = await adminDeleteUpgradeCodeFn({ data: { id: row.id } })
    if (!result.ok) {
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    toast.success('升级码已删除')
    setDeleting(null)
    await refresh()
  }

  const rows = codes.data ?? []

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title="升级码"
        description="用户填入升级码后升到指定等级；同一用户对同一升级码只能兑换一次，且只会升到比当前更高的等级"
        actions={
          <Button leadingIcon={RiAddLine} onClick={() => setCreating(true)}>
            新建升级码
          </Button>
        }
      >
        {codes.isLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="size-5" />
          </div>
        ) : null}

        {codes.isError ? (
          <ErrorState
            error={codes.error}
            title="升级码列表加载失败"
            onRetry={() => void codes.refetch()}
          />
        ) : null}

        {!codes.isLoading && !codes.isError && rows.length === 0 ? (
          <EmptyHint>还没有升级码。新建一个并把码发给用户即可。</EmptyHint>
        ) : null}

        <div className="flex flex-col gap-3">
          {rows.map((row) => (
            <div
              key={row.id}
              className="rounded-2xl border border-border-button-default p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <code
                    className="font-mono text-body-medium tracking-wider text-text-primary"
                    dir="ltr"
                  >
                    {formatCode(row.code)}
                  </code>
                  <Chip color="purple">{row.levelName}</Chip>
                  <Chip color={row.enabled ? 'lime' : 'gray'}>
                    {row.enabled ? '启用中' : '已停用'}
                  </Chip>
                  <Chip color="neutral">
                    已用 {row.usedCount}
                    {row.maxUses === null ? ' / 不限' : ` / ${row.maxUses}`}
                  </Chip>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    size="small"
                    variant="secondary"
                    leadingIcon={RiFileCopyLine}
                    onClick={() => void copy(formatCode(row.code))}
                  >
                    复制
                  </Button>
                  <Switch
                    size="sm"
                    isSelected={row.enabled}
                    onChange={(value) => void toggleEnabled(row, value)}
                    aria-label={`启用升级码 ${formatCode(row.code)}`}
                  >
                    启用
                  </Switch>
                  <Button
                    size="small"
                    variant="ghost"
                    aria-label={`删除升级码 ${formatCode(row.code)}`}
                    onClick={() => setDeleting(row)}
                    disabled={busy === row.id}
                  >
                    <RiDeleteBinLine className="size-4" aria-hidden />
                  </Button>
                </div>
              </div>

              <div className="mt-3 grid gap-2 text-caption-1-regular text-text-secondary sm:grid-cols-2">
                <span>
                  生效：{row.startsAt ? formatDateTime(row.startsAt) : '立即'}
                </span>
                <span>
                  失效：{row.endsAt ? formatDateTime(row.endsAt) : '长期有效'}
                </span>
                {row.note ? (
                  <span className="sm:col-span-2">备注：{row.note}</span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </PageSection>

      {creating ? (
        <CodeEditor
          levelOptions={levelOptions}
          onClose={() => setCreating(false)}
          onSaved={async () => {
            setCreating(false)
            await refresh()
          }}
        />
      ) : null}

      <AlertDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title="删除升级码"
        description={
          deleting
            ? `确定删除升级码「${formatCode(deleting.code)}」吗？已兑换 ${deleting.usedCount} 次，兑换记录会一并删除，已升级的用户等级不变。`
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

function CodeEditor({
  levelOptions,
  onClose,
  onSaved,
}: {
  levelOptions: { id: string; name: string }[]
  onClose: () => void
  onSaved: () => void
}) {
  const [form, setForm] = useState<CodeForm>(emptyForm())
  const [saving, setSaving] = useState(false)

  function patch(next: Partial<CodeForm>) {
    setForm((prev) => ({ ...prev, ...next }))
  }

  async function save() {
    if (saving) return
    if (!form.levelId) {
      toast.error('请选择升级到的等级')
      return
    }

    const maxUsesRaw = form.maxUses.trim()
    const maxUses = maxUsesRaw === '' ? null : Number(maxUsesRaw)
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) {
      toast.error('使用次数必须是大于 0 的整数，留空表示不限')
      return
    }

    const startsAt = toTimestamp(form.startsAt)
    const endsAt = toTimestamp(form.endsAt)
    if (startsAt !== null && endsAt !== null && endsAt <= startsAt) {
      toast.error('失效时间必须晚于生效时间')
      return
    }

    setSaving(true)
    try {
      const result = await adminCreateUpgradeCodeFn({
        data: {
          levelId: form.levelId,
          note: form.note.trim() || null,
          maxUses,
          startsAt,
          endsAt,
          code: form.code.trim() || null,
        },
      })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }
      toast.success(`升级码已创建：${formatCode(result.data.code)}`)
      onSaved()
    } catch {
      toast.error('创建失败，请检查网络后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen
      onOpenChange={(open) => (!open ? onClose() : undefined)}
      size="lg"
    >
      {(renderProps) => (
        <>
          <ModalHeader
            title="新建升级码"
            description="码留空则随机生成；生效与失效时间都可留空"
            icon={RiKey2Line}
          />
          <ModalBody className="flex flex-col gap-4">
            <Select
              label="升级到的等级"
              placeholder="请选择等级"
              selectedKey={form.levelId || null}
              onSelectionChange={(key) => patch({ levelId: String(key) })}
            >
              {levelOptions.map((option) => (
                <SelectItem key={option.id} id={option.id}>
                  {option.name}
                </SelectItem>
              ))}
            </Select>

            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="使用次数上限（留空 = 不限）"
                type="number"
                value={form.maxUses}
                onChange={(value) => patch({ maxUses: value })}
              />
              <Input
                label="自定义码（可选）"
                value={form.code}
                onChange={(value) => patch({ code: value })}
                placeholder="6-32 位字母或数字"
                autoCorrect="off"
                spellCheck="false"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="生效时间（留空 = 立即）"
                type="datetime-local"
                value={form.startsAt}
                onChange={(value) => patch({ startsAt: value })}
              />
              <Input
                label="失效时间（留空 = 长期有效）"
                type="datetime-local"
                value={form.endsAt}
                onChange={(value) => patch({ endsAt: value })}
              />
            </div>

            <Input
              label="备注（仅后台可见）"
              value={form.note}
              onChange={(value) => patch({ note: value })}
              placeholder="如：双十一活动 / 补偿码"
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              取消
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? '创建中…' : '创建'}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}
