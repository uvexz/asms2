import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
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
import { WithTooltip } from '#/components/base/tooltip/with-tooltip'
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
import { localizeError } from '#/i18n/errors'
import type { TranslationKey } from '#/i18n/types'

export const Route = createFileRoute('/admin/domains')({
  head: pageHead('admin:domains.pageTitle'),
  component: AdminDomains,
})

const STATUS_KEYS: Partial<Record<string, TranslationKey<'admin'>>> = {
  pending: 'domains.statusPending',
  verified: 'domains.statusVerified',
  failed: 'domains.statusFailed',
  disabled: 'domains.statusDisabled',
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
  providerDomainId: string | null
  providerCapabilities?: {
    send: boolean
    receive: boolean
    domainApi: boolean
    webhook: boolean
  }
  allowPermanentCreate: boolean
  allowTempCreate: boolean
  allowAgentCreate: boolean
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
  const { t } = useTranslation('admin')

  function statusLabel(status: string) {
    const key = STATUS_KEYS[status]
    return key ? t(key) : status
  }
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
      toast.error(localizeError(t, result.error))
      return
    }
    toast.success(
      t('domains.verifyStatus', {
        status: statusLabel(result.data.status),
      }),
    )
    await refresh()
  }

  async function update(id: string, patch: Record<string, unknown>) {
    const result = await adminUpdateDomainFn({ data: { id, ...patch } })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    await refresh()
  }

  async function remove() {
    if (!deleting) return
    const result = await adminDeleteDomainFn({ data: { id: deleting.id } })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('domains.deleted'))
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
      toast.error(localizeError(t, result.error))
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
    setAnnouncement(
      t('domains.movedTo', { hostname: row.hostname, position: to + 1 }),
    )
    void persistOrder(next)
  }

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title={t('domains.title')}
        description={t('domains.description')}
        actions={
          <Button leadingIcon={RiAddLine} onClick={() => setOpen(true)}>
            {t('domains.addDomain')}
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
            title={t('domains.loadFailed')}
            onRetry={() => void domains.refetch()}
          />
        ) : null}

        {!domains.isLoading &&
        !domains.isError &&
        (domains.data ?? []).length === 0 ? (
          <EmptyHint>{t('domains.empty')}</EmptyHint>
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
        title={t('domains.deleteTitle')}
        description={
          deleting
            ? t('domains.deleteConfirm', { hostname: deleting.hostname })
            : ''
        }
        confirmLabel={t('domains.delete')}
        cancelLabel={t('domains.cancel')}
        pendingLabel={t('domains.deleting')}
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
  const { t } = useTranslation('admin')

  function statusLabel(status: string) {
    const key = STATUS_KEYS[status]
    return key ? t(key) : status
  }
  const [expanded, setExpanded] = useState(false)
  const [marking, setMarking] = useState(false)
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

  async function markVerified() {
    setMarking(true)
    try {
      await onUpdate(item.id, { status: 'verified' })
    } catch {
      // 失败提示已经由调用方 toast 出来
    } finally {
      setMarking(false)
    }
  }

  const manualProvider = item.providerCapabilities?.domainApi === false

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
        <WithTooltip
          content={t('domains.dragAria', {
            hostname: item.hostname,
            index: index + 1,
            total,
          })}
        >
          <span
            role="button"
            tabIndex={0}
            draggable
            aria-label={t('domains.dragAria', {
              hostname: item.hostname,
              index: index + 1,
              total,
            })}
            onDragStart={(event) => onDragStart(event, item.id)}
            onDragEnd={onDragEnd}
            onKeyDown={handleKeyDown}
            className="shrink-0 cursor-grab rounded-md p-1 text-foreground-icon-tertiary outline-none hover:bg-background-secondary-hover hover:text-foreground-icon-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring active:cursor-grabbing"
          >
            <RiDraggable className="size-5" aria-hidden />
          </span>
        </WithTooltip>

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
            {statusLabel(item.status)}
          </Chip>
          <Chip color="gray">{item.providerLabel}</Chip>
          <Chip color={item.allowPermanentCreate ? 'blue' : 'neutral'}>
            {item.allowPermanentCreate
              ? t('domains.createPermanentOn')
              : t('domains.createPermanentOff')}
          </Chip>
          <Chip color={item.allowTempCreate ? 'cyan' : 'neutral'}>
            {item.allowTempCreate
              ? t('domains.createTempOn')
              : t('domains.createTempOff')}
          </Chip>
          <Chip color={item.allowAgentCreate ? 'purple' : 'neutral'}>
            {item.allowAgentCreate
              ? t('domains.createAgentOn')
              : t('domains.createAgentOff')}
          </Chip>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {manualProvider ? (
            item.status !== 'verified' ? (
              <Button
                size="small"
                variant="secondary"
                leadingIcon={RiCheckLine}
                onClick={() => void markVerified()}
                disabled={marking}
              >
                {marking
                  ? t('domains.markingVerified')
                  : t('domains.markVerified')}
              </Button>
            ) : null
          ) : (
            <Button
              size="small"
              variant="secondary"
              leadingIcon={RiRefreshLine}
              onClick={() => onVerify(item.id)}
              disabled={busy}
            >
              {t('domains.verify')}
            </Button>
          )}
          <Button
            size="small"
            variant="ghost"
            aria-label={t('domains.deleteAria', { hostname: item.hostname })}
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
              label={t('domains.allowPermanent')}
              value={item.allowPermanentCreate}
              onChange={(value) =>
                onUpdate(item.id, { allowPermanentCreate: value })
              }
            />
            <ToggleCell
              label={t('domains.allowTemp')}
              value={item.allowTempCreate}
              onChange={(value) =>
                onUpdate(item.id, { allowTempCreate: value })
              }
            />
            <ToggleCell
              label={t('domains.allowAgent')}
              value={item.allowAgentCreate}
              onChange={(value) =>
                onUpdate(item.id, { allowAgentCreate: value })
              }
            />
            <ToggleCell
              label={t('domains.receiving')}
              value={item.receivingEnabled}
              onChange={(value) =>
                onUpdate(item.id, { receivingEnabled: value })
              }
            />
            {item.providerCapabilities?.send === false ? null : (
              <ToggleCell
                label={t('domains.sending')}
                value={item.sendingEnabled}
                onChange={(value) =>
                  onUpdate(item.id, { sendingEnabled: value })
                }
              />
            )}
            <ToggleCell
              label={t('domains.defaultPermanent')}
              value={item.isDefaultPermanent}
              onChange={(value) =>
                onUpdate(item.id, { isDefaultPermanent: value })
              }
            />
            <ToggleCell
              label={t('domains.defaultTemp')}
              value={item.isDefaultTemp}
              onChange={(value) => onUpdate(item.id, { isDefaultTemp: value })}
            />
          </div>

          {manualProvider ? (
            <p className="mt-3 text-caption-1-regular text-text-tertiary">
              {t('domains.manualProviderHint')}
            </p>
          ) : null}

          {records.length > 0 ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-caption-1-medium text-accent-700">
                {t('domains.dnsRecords', { count: records.length })}
              </summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[520px] text-start text-caption-1-regular">
                  <thead className="text-text-tertiary">
                    <tr>
                      <th className="py-1.5 pe-3 text-start font-medium">
                        {t('domains.type')}
                      </th>
                      <th className="py-1.5 pe-3 text-start font-medium">
                        {t('domains.host')}
                      </th>
                      <th className="py-1.5 pe-3 text-start font-medium">
                        {t('domains.value')}
                      </th>
                      <th className="py-1.5 text-start font-medium">
                        {t('domains.priority')}
                      </th>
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
  providers: {
    id: string
    label: string
    capabilities: { domainApi: boolean; send: boolean }
  }[]
  onCreated: () => void
}) {
  const { t } = useTranslation('admin')
  const [hostname, setHostname] = useState('')
  const [providerId, setProviderId] = useState<string | null>(null)
  const [allowPermanentCreate, setAllowPermanentCreate] = useState(true)
  const [allowTempCreate, setAllowTempCreate] = useState(true)
  const [allowAgentCreate, setAllowAgentCreate] = useState(true)
  const [loading, setLoading] = useState(false)
  const selectedProvider = providers.find((item) => item.id === providerId)
  const manualProvider = selectedProvider?.capabilities.domainApi === false

  async function submit() {
    if (!hostname.trim()) {
      toast.error(t('domains.errDomain'))
      return
    }
    if (!providerId) {
      toast.error(t('domains.errProvider'))
      return
    }
    if (!allowPermanentCreate && !allowTempCreate && !allowAgentCreate) {
      toast.error(t('domains.errToggle'))
      return
    }
    setLoading(true)
    const result = await adminCreateDomainFn({
      data: {
        hostname: hostname.trim().toLowerCase(),
        providerConfigId: providerId,
        allowPermanentCreate,
        allowTempCreate,
        allowAgentCreate,
      },
    })
    setLoading(false)
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    toast.success(
      result.data.manual ? t('domains.createdManual') : t('domains.created'),
    )
    setHostname('')
    onCreated()
    onOpenChange(false)
  }

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      {(renderProps) => (
        <>
          <ModalHeader
            title={t('domains.addTitle')}
            description={t('domains.addDesc')}
          />
          <ModalBody className="flex flex-col gap-4">
            <Input
              label={t('domains.domain')}
              placeholder="mail.example.com"
              value={hostname}
              onChange={setHostname}
              inputDir="ltr"
            />
            <Select
              label={t('domains.provider')}
              placeholder={t('domains.selectProvider')}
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
                label={t('domains.allowPermanent')}
                value={allowPermanentCreate}
                onChange={setAllowPermanentCreate}
              />
              <ToggleCell
                label={t('domains.allowTemp')}
                value={allowTempCreate}
                onChange={setAllowTempCreate}
              />
              <ToggleCell
                label={t('domains.allowAgent')}
                value={allowAgentCreate}
                onChange={setAllowAgentCreate}
              />
            </div>
            <p className="text-caption-1-regular text-text-tertiary">
              {manualProvider
                ? t('domains.manualHint')
                : t('domains.togglesHint')}
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              {t('domains.cancel')}
            </Button>
            <Button
              leadingIcon={RiCheckLine}
              onClick={submit}
              disabled={loading}
            >
              {loading ? t('domains.creating') : t('domains.create')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}
