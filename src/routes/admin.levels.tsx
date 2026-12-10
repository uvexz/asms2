import { useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  RiAddLine,
  RiDeleteBinLine,
  RiPencilLine,
  RiStarFill,
  RiStarLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Checkbox } from '#/components/base/checkbox/checkbox'
import { Input } from '#/components/base/input/input'
import {
  AlertDialog,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import { Switch } from '#/components/base/switch/switch'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { EmptyHint, PageSection } from '#/components/admin/ui'
import {
  adminCreateLevelFn,
  adminDeleteLevelFn,
  adminListDomainsFn,
  adminListLevelsFn,
  adminSetDefaultLevelFn,
  adminUpdateLevelFn,
} from '#/server/fns/admin'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'

export const Route = createFileRoute('/admin/levels')({
  head: () => ({ meta: [{ title: '用户等级 · 管理后台' }] }),
  component: AdminLevels,
})

interface LevelRow {
  id: string
  name: string
  description: string | null
  permanentMailboxLimit: number
  tempCreatePerHour: number
  dailySendLimit: number
  permanentDomainIds: string[] | null
  tempDomainIds: string[] | null
  allowAttachments: boolean
  isDefault: boolean
  sortOrder: number
  upgradeHint: string | null
  userCount: number
}

interface LevelForm {
  id?: string
  name: string
  description: string
  permanentMailboxLimit: string
  tempCreatePerHour: string
  dailySendLimit: string
  permanentDomainIds: string[]
  tempDomainIds: string[]
  allowAttachments: boolean
  sortOrder: string
  upgradeHint: string
}

function emptyForm(): LevelForm {
  return {
    name: '',
    description: '',
    permanentMailboxLimit: '5',
    tempCreatePerHour: '20',
    dailySendLimit: '5',
    permanentDomainIds: [],
    tempDomainIds: [],
    allowAttachments: true,
    sortOrder: '0',
    upgradeHint: '',
  }
}

function rowToForm(row: LevelRow): LevelForm {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    permanentMailboxLimit: String(row.permanentMailboxLimit),
    tempCreatePerHour: String(row.tempCreatePerHour),
    dailySendLimit: String(row.dailySendLimit),
    permanentDomainIds: row.permanentDomainIds ?? [],
    tempDomainIds: row.tempDomainIds ?? [],
    allowAttachments: row.allowAttachments,
    sortOrder: String(row.sortOrder),
    upgradeHint: row.upgradeHint ?? '',
  }
}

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
        description="等级决定用户的邮箱数量、发件额度、可用域名与附件接收权限；个人配额覆盖优先于等级，等级优先于站点兜底"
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
          <EmptyHint>还没有等级。新建一个等级并设为默认后，新用户注册即会获得。</EmptyHint>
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

function LevelCard({
  row,
  busy,
  onEdit,
  onDelete,
  onSetDefault,
}: {
  row: LevelRow
  busy: boolean
  onEdit: () => void
  onDelete: () => void
  onSetDefault: () => void
}) {
  return (
    <div className="rounded-2xl border border-border-button-default p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 truncate text-body-medium text-text-primary">
            {row.name}
          </span>
          {row.isDefault ? <Chip color="lime">注册默认</Chip> : null}
          <Chip color="gray">排序 {row.sortOrder}</Chip>
          <Chip color="neutral">{row.userCount} 个用户</Chip>
        </div>
        <div className="flex items-center gap-1">
          {row.isDefault ? null : (
            <Button
              size="small"
              variant="secondary"
              leadingIcon={RiStarLine}
              onClick={onSetDefault}
              disabled={busy}
            >
              设为默认
            </Button>
          )}
          <Button
            size="small"
            variant="ghost"
            leadingIcon={RiPencilLine}
            onClick={onEdit}
            aria-label={`编辑等级 ${row.name}`}
          >
            编辑
          </Button>
          <Button
            size="small"
            variant="ghost"
            aria-label={`删除等级 ${row.name}`}
            onClick={onDelete}
            disabled={row.isDefault}
          >
            <RiDeleteBinLine className="size-4" aria-hidden />
          </Button>
        </div>
      </div>

      {row.description ? (
        <p className="mt-1 text-caption-1-regular text-text-tertiary">
          {row.description}
        </p>
      ) : null}

      <div className="mt-3 grid gap-2 text-caption-1-regular text-text-secondary sm:grid-cols-2 lg:grid-cols-4">
        <span>长期邮箱：{row.permanentMailboxLimit} 个</span>
        <span>临时邮箱：{row.tempCreatePerHour} 个/小时</span>
        <span>每日发件：{row.dailySendLimit} 封</span>
        <span>接收附件：{row.allowAttachments ? '支持' : '不支持'}</span>
        <span className="sm:col-span-2 lg:col-span-4">
          长期域名：
          {row.permanentDomainIds
            ? `限 ${row.permanentDomainIds.length} 个`
            : '不限'}
          {' · '}临时域名：
          {row.tempDomainIds ? `限 ${row.tempDomainIds.length} 个` : '不限'}
        </span>
      </div>
      {row.upgradeHint ? (
        <p className="mt-2 text-caption-1-regular text-text-tertiary">
          升级提示：{row.upgradeHint}
        </p>
      ) : null}
    </div>
  )
}

function LevelEditor({
  form: initial,
  domainOptions,
  onClose,
  onSaved,
}: {
  form: LevelForm
  domainOptions: { id: string; hostname: string }[]
  onClose: () => void
  onSaved: () => void
}) {
  const [form, setForm] = useState<LevelForm>(initial)
  const [saving, setSaving] = useState(false)

  function patch(next: Partial<LevelForm>) {
    setForm((prev) => ({ ...prev, ...next }))
  }

  function toggleDomain(
    key: 'permanentDomainIds' | 'tempDomainIds',
    id: string,
  ) {
    setForm((prev) => {
      const list = prev[key]
      return {
        ...prev,
        [key]: list.includes(id)
          ? list.filter((item) => item !== id)
          : [...list, id],
      }
    })
  }

  function toNumber(value: string, fallback: number): number {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }

  async function save() {
    if (saving) return
    if (!form.name.trim()) {
      toast.error('请填写等级名称')
      return
    }
    setSaving(true)
    const payload = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      permanentMailboxLimit: toNumber(form.permanentMailboxLimit, 0),
      tempCreatePerHour: toNumber(form.tempCreatePerHour, 20),
      dailySendLimit: toNumber(form.dailySendLimit, 0),
      permanentDomainIds:
        form.permanentDomainIds.length > 0 ? form.permanentDomainIds : null,
      tempDomainIds: form.tempDomainIds.length > 0 ? form.tempDomainIds : null,
      allowAttachments: form.allowAttachments,
      sortOrder: toNumber(form.sortOrder, 0),
      upgradeHint: form.upgradeHint.trim() || null,
    }
    try {
      const result = form.id
        ? await adminUpdateLevelFn({ data: { id: form.id, ...payload } })
        : await adminCreateLevelFn({ data: payload })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }
      toast.success(form.id ? '等级已更新' : '等级已创建')
      onSaved()
    } catch {
      toast.error('保存失败，请检查网络后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal isOpen onOpenChange={(open) => (!open ? onClose() : undefined)} size="lg">
      {(renderProps) => (
        <>
          <ModalHeader
            title={form.id ? '编辑等级' : '新建等级'}
            description="留空域名 = 不限制该类型邮箱的可用域名"
            icon={RiStarFill}
          />
          <ModalBody className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="等级名称"
                value={form.name}
                onChange={(value) => patch({ name: value })}
                placeholder="如：基础版 / 专业版"
              />
              <Input
                label="排序（越大等级越高）"
                type="number"
                value={form.sortOrder}
                onChange={(value) => patch({ sortOrder: value })}
              />
            </div>
            <Input
              label="描述"
              value={form.description}
              onChange={(value) => patch({ description: value })}
              placeholder="展示给用户的等级说明（可选）"
            />
            <div className="grid gap-3 sm:grid-cols-3">
              <Input
                label="长期邮箱数量"
                type="number"
                value={form.permanentMailboxLimit}
                onChange={(value) => patch({ permanentMailboxLimit: value })}
              />
              <Input
                label="临时邮箱（每小时）"
                type="number"
                value={form.tempCreatePerHour}
                onChange={(value) => patch({ tempCreatePerHour: value })}
              />
              <Input
                label="每日发件数量"
                type="number"
                value={form.dailySendLimit}
                onChange={(value) => patch({ dailySendLimit: value })}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-caption-1-semibold text-text-secondary">
                长期邮箱可用域名（不选 = 不限）
              </span>
              <DomainPicker
                options={domainOptions}
                selected={form.permanentDomainIds}
                onToggle={(id) => toggleDomain('permanentDomainIds', id)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-caption-1-semibold text-text-secondary">
                临时邮箱可用域名（不选 = 不限）
              </span>
              <DomainPicker
                options={domainOptions}
                selected={form.tempDomainIds}
                onToggle={(id) => toggleDomain('tempDomainIds', id)}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2">
              <span className="text-body-regular text-text-primary">
                支持接收附件
              </span>
              <Switch
                isSelected={form.allowAttachments}
                onChange={(value) => patch({ allowAttachments: value })}
              />
            </div>

            <Input
              label="升级引导文案"
              value={form.upgradeHint}
              onChange={(value) => patch({ upgradeHint: value })}
              placeholder="额度用尽时展示，如：联系管理员升级到专业版"
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              取消
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

function DomainPicker({
  options,
  selected,
  onToggle,
}: {
  options: { id: string; hostname: string }[]
  selected: string[]
  onToggle: (id: string) => void
}) {
  if (options.length === 0) {
    return (
      <p className="text-caption-1-regular text-text-tertiary">
        暂无可选域名（请先在域名管理中添加）。
      </p>
    )
  }
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2 rounded-xl border border-border-button-default p-3">
      {options.map((option) => (
        <Checkbox
          key={option.id}
          isSelected={selected.includes(option.id)}
          onChange={() => onToggle(option.id)}
          size="sm"
        >
          {option.hostname}
        </Checkbox>
      ))}
    </div>
  )
}
