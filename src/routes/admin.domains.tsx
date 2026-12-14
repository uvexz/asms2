import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  RiAddLine,
  RiArrowDownSLine,
  RiCheckLine,
  RiDeleteBinLine,
  RiDraggable,
  RiRefreshLine,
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
  adminCreateDomainFn,
  adminDeleteDomainFn,
  adminListDomainsFn,
  adminListProvidersFn,
  adminReorderDomainsFn,
  adminUpdateDomainFn,
  adminVerifyDomainFn,
} from '#/server/fns/admin'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { cx } from '#/utils/cx'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/domains')({
  head: pageHead('域名管理 · 管理后台'),
  component: AdminDomains,
})

const STATUS_LABEL: Record<string, string> = {
  pending: '待验证',
  verified: '已验证',
  failed: '验证失败',
  disabled: '已停用',
}

interface DnsRecordView {
  type: string
  name: string
  value: string
  priority?: number
}

/** 列表里用到的域名字段；服务端返回的行结构兼容这个子集 */
interface AdminDomainRow {
  id: string
  hostname: string
  status: string
  providerLabel: string
  allowPermanentCreate: boolean
  allowTempCreate: boolean
  receivingEnabled: boolean
  sendingEnabled: boolean
  isDefaultPermanent: boolean
  isDefaultTemp: boolean
  dnsRecordsJson: string | null
}

/** 历史数据里的 JSON 可能损坏，不能让整个域名页跟着崩溃 */
function parseDnsRecords(json: string | null): DnsRecordView[] {
  if (!json) return []
  try {
    const parsed: unknown = JSON.parse(json)
    return Array.isArray(parsed) ? (parsed as DnsRecordView[]) : []
  } catch {
    return []
  }
}

/** 把拖拽中的 id 插到 overId 之前或之后；顺序没变化时返回原数组 */
function moveId(
  ids: string[],
  dragId: string,
  overId: string,
  after: boolean,
): string[] {
  const from = ids.indexOf(dragId)
  if (from < 0) return ids
  const next = ids.filter((id) => id !== dragId)
  const target = next.indexOf(overId)
  if (target < 0) return ids
  next.splice(after ? target + 1 : target, 0, dragId)
  return next.every((id, index) => id === ids[index]) ? ids : next
}

function AdminDomains() {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<{
    id: string
    hostname: string
  } | null>(null)

  // 排序先落在本地，拖拽过程实时预览；松手/按键后再写回服务端
  const [orderedIds, setOrderedIds] = useState<string[] | null>(null)
  const orderedIdsRef = useRef<string[] | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const dragIdRef = useRef<string | null>(null)
  const droppedRef = useRef(false)
  const [announcement, setAnnouncement] = useState('')

  const domains = useQuery({
    queryKey: queryKeys.admin.domains,
    queryFn: async () => unwrap(await adminListDomainsFn()),
  })
  const providers = useQuery({
    queryKey: queryKeys.admin.providers,
    queryFn: async () => unwrap(await adminListProvidersFn()),
  })

  const rows = domains.data

  useEffect(() => {
    if (!rows) return
    const ids = rows.map((row) => row.id)
    orderedIdsRef.current = ids
    setOrderedIds(ids)
  }, [rows])

  const orderedRows = useMemo(() => {
    const list: AdminDomainRow[] = rows ?? []
    if (!orderedIds) return list
    const byId = new Map(list.map((row) => [row.id, row] as const))
    const sorted: AdminDomainRow[] = []
    for (const id of orderedIds) {
      const row = byId.get(id)
      if (row) sorted.push(row)
    }
    // 排序快照里没有的新域名（并发新增）追加在末尾，避免直接消失
    for (const row of list) {
      if (!orderedIds.includes(row.id)) sorted.push(row)
    }
    return sorted
  }, [rows, orderedIds])

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.domains }),
      queryClient.invalidateQueries({ queryKey: ['domains'] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.publicLoginConfig }),
    ])
  }

  async function verify(id: string) {
    setBusy(id)
    const result = await adminVerifyDomainFn({ data: { id } })
    setBusy(null)
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    toast.success(
      `验证状态：${STATUS_LABEL[result.data.status] ?? result.data.status}`,
    )
    await refresh()
  }

  async function update(id: string, patch: Record<string, unknown>) {
    const result = await adminUpdateDomainFn({ data: { id, ...patch } })
    if (!result.ok) {
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    await refresh()
  }

  async function remove() {
    if (!deleting) return
    const result = await adminDeleteDomainFn({ data: { id: deleting.id } })
    if (!result.ok) {
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    toast.success('域名已删除')
    setDeleting(null)
    await refresh()
  }

  function resetOrder() {
    const ids = (rows ?? []).map((row) => row.id)
    orderedIdsRef.current = ids
    setOrderedIds(ids)
  }

  async function persistOrder(ids: string[]) {
    const result = await adminReorderDomainsFn({ data: { ids } })
    if (!result.ok) {
      toast.error(result.error.message)
      resetOrder()
      return
    }
    await refresh()
  }

  function startDrag(event: DragEvent<HTMLElement>, id: string) {
    const card = event.currentTarget.closest('[data-domain-card]')
    if (card instanceof HTMLElement) {
      event.dataTransfer.setDragImage(card, 24, 24)
    }
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', id)
    dragIdRef.current = id
    droppedRef.current = false
    setDraggingId(id)
  }

  function dragOver(event: DragEvent<HTMLElement>, overId: string) {
    const dragId = dragIdRef.current
    if (!dragId) return
    // 悬停在自己身上也要放行，否则松手时浏览器认为这里不可放置
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (dragId === overId) return

    const base = orderedIdsRef.current ?? (rows ?? []).map((row) => row.id)
    const rect = event.currentTarget.getBoundingClientRect()
    const after = event.clientY > rect.top + rect.height / 2
    const next = moveId(base, dragId, overId, after)
    if (next === base) return
    orderedIdsRef.current = next
    setOrderedIds(next)
  }

  function drop(event: DragEvent<HTMLElement>) {
    event.preventDefault()
    droppedRef.current = true
    dragIdRef.current = null
    setDraggingId(null)
    const ids = orderedIdsRef.current
    if (ids) void persistOrder(ids)
  }

  function endDrag() {
    dragIdRef.current = null
    setDraggingId(null)
    // 拖到列表外取消时把本地预览恢复成服务端顺序
    if (!droppedRef.current) resetOrder()
    droppedRef.current = false
  }

  function moveByKeyboard(row: AdminDomainRow, delta: number) {
    const base = orderedIdsRef.current ?? (rows ?? []).map((item) => item.id)
    const from = base.indexOf(row.id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= base.length) return
    const next = [...base]
    next.splice(from, 1)
    next.splice(to, 0, row.id)
    orderedIdsRef.current = next
    setOrderedIds(next)
    setAnnouncement(`「${row.hostname}」已移动到第 ${to + 1} 位`)
    void persistOrder(next)
  }

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title="域名管理"
        description="添加并完成域名验证后，用户即可使用该域名创建邮箱并收发邮件。卡片默认折叠，拖拽左侧手柄可调整域名顺序，排序会同步到所有域名选择列表"
        actions={
          <Button leadingIcon={RiAddLine} onClick={() => setOpen(true)}>
            添加域名
          </Button>
        }
      >
        {domains.isLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="size-5" />
          </div>
        ) : null}

        {domains.isError ? (
          <ErrorState
            error={domains.error}
            title="域名列表加载失败"
            onRetry={() => void domains.refetch()}
          />
        ) : null}

        {!domains.isLoading &&
        !domains.isError &&
        (domains.data ?? []).length === 0 ? (
          <EmptyHint>
            暂未添加任何域名。请先添加域名并完成 DNS
            验证，随后即可提供收发服务。
          </EmptyHint>
        ) : null}

        <p className="sr-only" aria-live="polite">
          {announcement}
        </p>

        <div className="flex flex-col gap-3">
          {orderedRows.map((item, index) => (
            <DomainCard
              key={item.id}
              item={item}
              index={index}
              total={orderedRows.length}
              dragging={draggingId === item.id}
              busy={busy === item.id}
              onDragStart={startDrag}
              onDragOver={dragOver}
              onDrop={drop}
              onDragEnd={endDrag}
              onMove={moveByKeyboard}
              onVerify={(id) => void verify(id)}
              onDelete={(row) =>
                setDeleting({ id: row.id, hostname: row.hostname })
              }
              onUpdate={update}
            />
          ))}
        </div>
      </PageSection>

      <AddDomainModal
        open={open}
        onOpenChange={setOpen}
        providers={providers.data ?? []}
        onCreated={() => void refresh()}
      />

      <AlertDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(next) => {
          if (!next) setDeleting(null)
        }}
        title="删除域名"
        description={
          deleting
            ? `确定删除「${deleting.hostname}」吗？若该域名下仍存在邮箱记录（包括已删除但仍在保留期的邮箱），系统将阻止删除以防数据丢失。`
            : ''
        }
        confirmLabel="删除"
        cancelLabel="取消"
        pendingLabel="删除中…"
        onConfirm={remove}
      />
    </div>
  )
}

function DomainCard({
  item,
  index,
  total,
  dragging,
  busy,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onMove,
  onVerify,
  onDelete,
  onUpdate,
}: {
  item: AdminDomainRow
  index: number
  total: number
  dragging: boolean
  busy: boolean
  onDragStart: (event: DragEvent<HTMLElement>, id: string) => void
  onDragOver: (event: DragEvent<HTMLElement>, id: string) => void
  onDrop: (event: DragEvent<HTMLElement>) => void
  onDragEnd: () => void
  onMove: (row: AdminDomainRow, delta: number) => void
  onVerify: (id: string) => void
  onDelete: (row: AdminDomainRow) => void
  onUpdate: (id: string, patch: Record<string, unknown>) => Promise<void>
}) {
  const [expanded, setExpanded] = useState(false)
  const records = parseDnsRecords(item.dnsRecordsJson)
  const panelId = `domain-panel-${item.id}`

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      onMove(item, -1)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      onMove(item, 1)
    }
  }

  return (
    <div
      data-domain-card
      onDragOver={(event) => onDragOver(event, item.id)}
      onDrop={onDrop}
      className={cx(
        'rounded-2xl border bg-background-primary-default transition-colors',
        dragging
          ? 'border-accent-500'
          : 'border-border-button-default hover:border-border-button-hover',
      )}
    >
      <div className="flex items-center gap-2 p-4">
        <span
          role="button"
          tabIndex={0}
          draggable
          aria-label={`拖动调整「${item.hostname}」的顺序（第 ${index + 1} 项，共 ${total} 项），或按上下方向键移动`}
          onDragStart={(event) => onDragStart(event, item.id)}
          onDragEnd={onDragEnd}
          onKeyDown={handleKeyDown}
          className="shrink-0 cursor-grab rounded-md p-1 text-foreground-icon-tertiary outline-none hover:bg-background-secondary-hover hover:text-foreground-icon-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring active:cursor-grabbing"
        >
          <RiDraggable className="size-5" aria-hidden />
        </span>

        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-controls={expanded ? panelId : undefined}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2 rounded-xl p-1 text-start outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <RiArrowDownSLine
            className={cx(
              'size-5 shrink-0 text-foreground-icon-quaternary transition-transform',
              expanded && 'rotate-180',
            )}
            aria-hidden
          />
          <span className="min-w-0 break-all text-body-medium text-text-primary">
            {item.hostname}
          </span>
          <Chip
            color={
              item.status === 'verified'
                ? 'lime'
                : item.status === 'failed'
                  ? 'rose'
                  : 'yellow'
            }
          >
            {STATUS_LABEL[item.status] ?? item.status}
          </Chip>
          <Chip color="gray">{item.providerLabel}</Chip>
          <Chip color={item.allowPermanentCreate ? 'blue' : 'neutral'}>
            {item.allowPermanentCreate ? '可建主邮箱' : '主邮箱已关'}
          </Chip>
          <Chip color={item.allowTempCreate ? 'cyan' : 'neutral'}>
            {item.allowTempCreate ? '可建别名邮箱' : '别名邮箱已关'}
          </Chip>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="small"
            variant="secondary"
            leadingIcon={RiRefreshLine}
            onClick={() => onVerify(item.id)}
            disabled={busy}
          >
            验证
          </Button>
          <Button
            size="small"
            variant="ghost"
            aria-label={`删除域名 ${item.hostname}`}
            onClick={() => onDelete(item)}
          >
            <RiDeleteBinLine className="size-4" aria-hidden />
          </Button>
        </div>
      </div>

      {expanded ? (
        <div id={panelId} className="border-t border-separator-border p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <ToggleCell
              label="允许新建主邮箱"
              value={item.allowPermanentCreate}
              onChange={(value) =>
                onUpdate(item.id, { allowPermanentCreate: value })
              }
            />
            <ToggleCell
              label="允许新建别名邮箱"
              value={item.allowTempCreate}
              onChange={(value) =>
                onUpdate(item.id, { allowTempCreate: value })
              }
            />
            <ToggleCell
              label="接收邮件"
              value={item.receivingEnabled}
              onChange={(value) =>
                onUpdate(item.id, { receivingEnabled: value })
              }
            />
            <ToggleCell
              label="发送邮件"
              value={item.sendingEnabled}
              onChange={(value) => onUpdate(item.id, { sendingEnabled: value })}
            />
            <ToggleCell
              label="默认主域"
              value={item.isDefaultPermanent}
              onChange={(value) =>
                onUpdate(item.id, { isDefaultPermanent: value })
              }
            />
            <ToggleCell
              label="默认别名域"
              value={item.isDefaultTemp}
              onChange={(value) => onUpdate(item.id, { isDefaultTemp: value })}
            />
          </div>

          {records.length > 0 ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-caption-1-medium text-accent-700">
                DNS 记录（{records.length} 条）
              </summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[520px] text-start text-caption-1-regular">
                  <thead className="text-text-tertiary">
                    <tr>
                      <th className="py-1.5 pe-3 text-start font-medium">
                        类型
                      </th>
                      <th className="py-1.5 pe-3 text-start font-medium">
                        主机
                      </th>
                      <th className="py-1.5 pe-3 text-start font-medium">值</th>
                      <th className="py-1.5 text-start font-medium">优先级</th>
                    </tr>
                  </thead>
                  <tbody className="text-text-secondary">
                    {records.map((record, recordIndex) => (
                      <tr
                        key={recordIndex}
                        className="border-t border-separator-border"
                      >
                        <td className="py-1.5 pe-3">{record.type}</td>
                        <td className="py-1.5 pe-3 font-mono">{record.name}</td>
                        <td className="max-w-[280px] truncate py-1.5 pe-3 font-mono">
                          {record.value}
                        </td>
                        <td className="py-1.5">{record.priority ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function ToggleCell({
  label,
  value,
  onChange,
}: {
  label: string
  value: boolean
  onChange: (value: boolean) => void | Promise<void>
}) {
  // Turso 往返期间锁住开关，避免用户重复点击后状态来回跳
  const [pending, setPending] = useState(false)
  return (
    <label className="flex items-center justify-between gap-2 rounded-xl bg-background-secondary-default px-3 py-2">
      <span className="text-caption-1-regular text-text-secondary">
        {label}
      </span>
      <Switch
        isSelected={value}
        isDisabled={pending}
        onChange={async (next) => {
          setPending(true)
          try {
            await onChange(next)
          } catch {
            // 失败提示已经由调用方 toast 出来
          } finally {
            setPending(false)
          }
        }}
      />
    </label>
  )
}

function AddDomainModal({
  open,
  onOpenChange,
  providers,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  providers: { id: string; label: string }[]
  onCreated: () => void
}) {
  const [hostname, setHostname] = useState('')
  const [providerId, setProviderId] = useState<string | null>(null)
  const [allowPermanentCreate, setAllowPermanentCreate] = useState(true)
  const [allowTempCreate, setAllowTempCreate] = useState(true)
  const [loading, setLoading] = useState(false)

  async function submit() {
    if (!hostname.trim()) {
      toast.error('请填写域名')
      return
    }
    if (!providerId) {
      toast.error('请选择服务商')
      return
    }
    if (!allowPermanentCreate && !allowTempCreate) {
      toast.error('至少要开启一种邮箱的新建权限')
      return
    }
    setLoading(true)
    const result = await adminCreateDomainFn({
      data: {
        hostname: hostname.trim().toLowerCase(),
        providerConfigId: providerId,
        allowPermanentCreate,
        allowTempCreate,
      },
    })
    setLoading(false)
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    toast.success('域名已创建，请按提示配置 DNS 后点击验证')
    setHostname('')
    onCreated()
    onOpenChange(false)
  }

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      {(renderProps) => (
        <>
          <ModalHeader
            title="添加域名"
            description="建议使用子域（如 mail.example.com），避免影响根域已有的企业邮箱"
          />
          <ModalBody className="flex flex-col gap-4">
            <Input
              label="域名"
              placeholder="mail.example.com"
              value={hostname}
              onChange={setHostname}
              inputDir="ltr"
            />
            <Select
              label="服务商"
              placeholder="选择服务商"
              selectedKey={providerId}
              onSelectionChange={(key) => setProviderId(String(key))}
            >
              {providers.map((item) => (
                <SelectItem key={item.id} id={item.id} textValue={item.label}>
                  {item.label}
                </SelectItem>
              ))}
            </Select>
            <div className="flex flex-col gap-2">
              <ToggleCell
                label="允许新建主邮箱"
                value={allowPermanentCreate}
                onChange={setAllowPermanentCreate}
              />
              <ToggleCell
                label="允许新建别名邮箱"
                value={allowTempCreate}
                onChange={setAllowTempCreate}
              />
            </div>
            <p className="text-caption-1-regular text-text-tertiary">
              上述开关仅控制能否使用该域名创建新邮箱，不影响已有邮箱正常收发。保存后将获取所需
              DNS 记录，请前往你的域名解析商处添加记录，再回到此处点击「验证」。
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              取消
            </Button>
            <Button
              leadingIcon={RiCheckLine}
              onClick={submit}
              disabled={loading}
            >
              {loading ? '创建中…' : '创建'}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}
