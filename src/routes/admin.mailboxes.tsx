import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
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
import { localizeError } from '#/i18n/errors'
import type { TranslationKey } from '#/i18n/types'

export const Route = createFileRoute('/admin/mailboxes')({
  head: pageHead('admin:mailboxesAdmin.pageTitle'),
  component: AdminMailboxes,
})

const PAGE_SIZE = 50

type KindFilter = AdminMailboxFilters['kind']
type StatusFilter = AdminMailboxFilters['status']
type MailboxStatus = 'active' | 'expired' | 'disabled' | 'deleted'

const STATUS_KEYS: Record<MailboxStatus, TranslationKey<'admin'>> = {
  active: 'mailboxesAdmin.statusActive',
  expired: 'mailboxesAdmin.statusExpired',
  disabled: 'mailboxesAdmin.statusDisabled',
  deleted: 'mailboxesAdmin.statusDeleted',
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
  const { t, i18n } = useTranslation('admin')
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
      toast.error(localizeError(t, result.error))
      return
    }
    toast.success(
      result.data.status === 'disabled'
        ? t('mailboxesAdmin.statusDisabled')
        : t('mailboxesAdmin.statusActive'),
    )
    await refresh()
  }

  async function remove() {
    if (!deleting) return
    const result = await adminDeleteMailboxFn({ data: { id: deleting.id } })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('mailboxesAdmin.statusDeleted'))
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
        title={t('mailboxesAdmin.title')}
        description={t('mailboxesAdmin.description')}
        actions={
          <div className="flex items-end gap-2">
            <Input
              aria-label={t('mailboxesAdmin.searchAria')}
              placeholder={t('mailboxesAdmin.searchPlaceholder')}
              className="w-full sm:w-64"
              leadingIcon={RiSearchLine}
              value={q}
              onChange={setQ}
            />
            <Button variant="secondary" size="small" onClick={submitSearch}>
              {t('mailboxesAdmin.search')}
            </Button>
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <Select
            aria-label={t('mailboxesAdmin.kindAria')}
            size="sm"
            selectedKey={kind}
            onSelectionChange={(key) => {
              if (key === null) return
              setKind(String(key) as KindFilter)
              resetPage()
            }}
          >
            <SelectItem id="all">{t('mailboxesAdmin.allKinds')}</SelectItem>
            <SelectItem id="permanent">
              {t('mailboxesAdmin.permanent')}
            </SelectItem>
            <SelectItem id="temp">{t('mailboxesAdmin.temp')}</SelectItem>
            <SelectItem id="agent">{t('mailboxesAdmin.agent')}</SelectItem>
          </Select>
          <Select
            aria-label={t('mailboxesAdmin.statusAria')}
            size="sm"
            selectedKey={status}
            onSelectionChange={(key) => {
              if (key === null) return
              setStatus(String(key) as StatusFilter)
              resetPage()
            }}
          >
            <SelectItem id="all">{t('mailboxesAdmin.allStatuses')}</SelectItem>
            <SelectItem id="active">
              {t('mailboxesAdmin.statusActive')}
            </SelectItem>
            <SelectItem id="expired">
              {t('mailboxesAdmin.statusExpired')}
            </SelectItem>
            <SelectItem id="disabled">
              {t('mailboxesAdmin.statusDisabled')}
            </SelectItem>
            <SelectItem id="deleted">
              {t('mailboxesAdmin.statusDeleted')}
            </SelectItem>
          </Select>
          <Select
            aria-label={t('mailboxesAdmin.domainAria')}
            size="sm"
            selectedKey={domainId ?? 'all'}
            onSelectionChange={(key) => {
              if (key === null) return
              setDomainId(String(key) === 'all' ? null : String(key))
              resetPage()
            }}
          >
            <SelectItem id="all">{t('mailboxesAdmin.allDomains')}</SelectItem>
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
            title={t('mailboxesAdmin.loadFailed')}
            onRetry={() => void query.refetch()}
          />
        ) : null}

        {!query.isLoading && !query.isError && rows.length === 0 ? (
          <EmptyHint>
            {filtering
              ? t('mailboxesAdmin.emptyFiltered')
              : t('mailboxesAdmin.empty')}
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
                      <Chip
                        color={
                          row.kind === 'permanent'
                            ? 'blue'
                            : row.kind === 'agent'
                              ? 'purple'
                              : 'cyan'
                        }
                      >
                        {row.kind === 'permanent'
                          ? t('mailboxesAdmin.permanent')
                          : row.kind === 'agent'
                            ? t('mailboxesAdmin.agent')
                            : t('mailboxesAdmin.temp')}
                      </Chip>
                      {row.retained ? (
                        <Chip color="purple">
                          {t('mailboxesAdmin.retained')}
                        </Chip>
                      ) : null}
                      <Chip color={STATUS_CHIP_COLOR[row.status]}>
                        {t(STATUS_KEYS[row.status])}
                      </Chip>
                      <Chip variant="caption" color="gray">
                        {t('mailboxesAdmin.messageCount', {
                          count: row.messageCount,
                        })}
                      </Chip>
                      {row.unreadCount > 0 ? (
                        <Chip variant="caption" color="blue">
                          {t('mailboxesAdmin.unreadCount', {
                            count: row.unreadCount,
                          })}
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
                        {t('mailboxesAdmin.owner', {
                          name:
                            row.ownerName || t('mailboxesAdmin.unknownUser'),
                        })}
                        {row.ownerEmail ? (
                          <>
                            {' · '}
                            <bdi dir="ltr">{row.ownerEmail}</bdi>
                          </>
                        ) : null}
                      </span>
                      <span>
                        {t('mailboxesAdmin.domainLabel', {
                          domain: row.domain || '—',
                        })}
                      </span>
                      <span>
                        {t('mailboxesAdmin.createdAt', {
                          time: formatDateTime(row.createdAt, i18n.language),
                        })}
                      </span>
                      <span>
                        {t('mailboxesAdmin.lastReceived', {
                          time: row.lastReceivedAt
                            ? formatDateTime(row.lastReceivedAt, i18n.language)
                            : '—',
                        })}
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
                          {t('mailboxesAdmin.expiresAt', {
                            time: formatDateTime(row.expiresAt, i18n.language),
                          })}
                        </span>
                      ) : null}
                      {row.status === 'deleted' && row.deletedAt !== null ? (
                        <span>
                          {t('mailboxesAdmin.deletedAt', {
                            time: formatDateTime(row.deletedAt, i18n.language),
                          })}
                        </span>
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
                        {row.status === 'disabled'
                          ? t('mailboxesAdmin.enable')
                          : t('mailboxesAdmin.disable')}
                      </Button>
                    ) : null}
                    {row.status !== 'deleted' ? (
                      <Button
                        size="small"
                        variant="ghost"
                        aria-label={t('mailboxesAdmin.deleteAria', { address })}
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
            unit={t('mailboxesAdmin.unit')}
            total={total}
          />
        ) : null}
      </PageSection>

      <ConfirmDeleteDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(next) => {
          if (!next) setDeleting(null)
        }}
        title={t('mailboxesAdmin.deleteTitle')}
        description={
          deleting
            ? t('mailboxesAdmin.deleteConfirm', { address: deleting.address })
            : ''
        }
        pendingLabel={t('mailboxesAdmin.deleting')}
        onConfirm={remove}
      />
      <AlertDialog
        isOpen={Boolean(confirming)}
        onOpenChange={(open) => {
          if (!open) setConfirming(null)
        }}
        title={t('mailboxesAdmin.disableTitle')}
        description={
          confirming
            ? t('mailboxesAdmin.disableConfirm', {
                address: confirming.address,
              })
            : ''
        }
        confirmLabel={t('mailboxesAdmin.disable')}
        cancelLabel={t('mailboxesAdmin.cancel')}
        pendingLabel={t('mailboxesAdmin.processing')}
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
