import { useMemo, useState } from 'react'
import {
  createFileRoute,
  getRouteApi,
  useNavigate,
} from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  RiAddLine,
  RiDeleteBinLine,
  RiDownloadLine,
  RiEditLine,
  RiFileCopyLine,
  RiMailOpenLine,
  RiRefreshLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { IconButton } from '#/components/base/buttons/icon-button'
import { Chip } from '#/components/base/badges/chip'
import { Counter } from '#/components/base/badges/counter'
import { Input } from '#/components/base/input/input'
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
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
  replaceMailboxInCaches,
  unwrap,
} from '#/lib/api'
import { MAILBOX_SENDER_NAME_MAX_LENGTH } from '#/lib/limits'
import { queryKeys } from '#/lib/query-keys'
import {
  listUncertainSendsFn,
  removeMailboxFn,
  updateMailboxSenderNameFn,
} from '#/server/fns/mail'
import type { MailboxView } from '#/server/mail/mailbox'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'

const rootApi = getRouteApi('__root__')

type TranslateLike = (...args: never[]) => unknown

function tr(
  t: TranslateLike,
  key: string,
  options?: Record<string, unknown>,
): string {
  return String(
    (t as unknown as (k: string, o?: Record<string, unknown>) => unknown)(
      key,
      options,
    ),
  )
}

function formatTtl(minutes: number, t: TranslateLike): string {
  if (minutes % 60 === 0) {
    return tr(t, 'settings:mailbox.ttlHours', { count: minutes / 60 })
  }
  return tr(t, 'settings:mailbox.ttlMinutes', { count: minutes })
}

export const Route = createFileRoute('/settings/mailbox')({
  head: pageHead('settings:mailbox.pageTitle'),
  component: MailboxSettingsPage,
})

async function copyAddress(address: string, t: TranslateLike) {
  try {
    await navigator.clipboard.writeText(address)
    toast.success(tr(t, 'settings:mailbox.addressCopied'))
  } catch {
    toast.error(tr(t, 'settings:mailbox.copyFailed'))
  }
}

function statusText(item: MailboxView, t: TranslateLike, locale: string) {
  if (item.kind !== 'temp') return null
  if (item.retained) return tr(t, 'settings:mailbox.statusRetained')
  if (item.status === 'expired') return tr(t, 'settings:mailbox.statusExpired')
  return remainingLabel(item.expiresAt, locale)
}

function MailboxSettingsPage() {
  const { site } = rootApi.useLoaderData()
  const { session } = Route.useRouteContext()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { t, i18n } = useTranslation(['settings', 'common'])
  const query = useInfiniteQuery(mailboxesInfiniteQuery())
  const uncertainQuery = useQuery({
    queryKey: queryKeys.uncertainSends,
    queryFn: async () => unwrap(await listUncertainSendsFn()),
    staleTime: 30_000,
  })
  const [createOpen, setCreateOpen] = useState(false)
  const [deleting, setDeleting] = useState<MailboxView | null>(null)
  const [exportingId, setExportingId] = useState<string | null>(null)
  const [editingSender, setEditingSender] = useState<MailboxView | null>(null)
  const [senderName, setSenderName] = useState('')
  const [savingSender, setSavingSender] = useState(false)
  const defaultSenderName = session?.name ?? ''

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
  const agent = mailboxes.filter((item) => item.kind === 'agent')

  async function remove() {
    if (!deleting) return
    const result = await removeMailboxFn({ data: { id: deleting.id } })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('mailbox.deleted'))
    removeMailboxFromCaches(queryClient, deleting.id)
    setDeleting(null)
    void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
    requestMailRefresh()
  }

  function openSenderEditor(item: MailboxView) {
    setSenderName(item.displayName ?? '')
    setEditingSender(item)
  }

  async function saveSenderName() {
    if (!editingSender || savingSender) return
    setSavingSender(true)
    try {
      const result = await updateMailboxSenderNameFn({
        data: {
          id: editingSender.id,
          senderName: senderName.trim() || null,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      replaceMailboxInCaches(queryClient, result.data)
      toast.success(t('mailbox.senderNameSaved'))
      setEditingSender(null)
    } catch (error) {
      toast.error(localizeError(t, error))
    } finally {
      setSavingSender(false)
    }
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
        throw new Error(payload?.error?.message ?? t('mailbox.exportFailed'))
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
      toast.success(t('mailbox.exported'))
    } catch (error) {
      toast.error(localizeError(t, error))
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
          const status = statusText(item, t, i18n.language)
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
                  {item.kind !== 'temp'
                    ? `${t(
                        item.displayName
                          ? 'mailbox.senderNameValue'
                          : 'mailbox.senderNameDefault',
                        {
                          name: item.displayName || defaultSenderName,
                        },
                      )} · `
                    : item.displayName
                      ? `${item.displayName} · `
                      : ''}
                  {t('mailbox.createdOn', {
                    time: formatDateTime(item.createdAt, i18n.language),
                  })}
                </span>
              </div>
              <div className="flex items-center gap-1">
                {item.kind !== 'temp' ? (
                  <IconButton
                    size="small"
                    icon={RiEditLine}
                    aria-label={t('mailbox.editSenderAria', {
                      address: item.address,
                    })}
                    onClick={() => openSenderEditor(item)}
                  />
                ) : null}
                <IconButton
                  size="small"
                  icon={RiFileCopyLine}
                  aria-label={t('mailbox.copyAria', { address: item.address })}
                  onClick={() => void copyAddress(item.address, t)}
                />
                <IconButton
                  size="small"
                  icon={RiMailOpenLine}
                  aria-label={t('mailbox.viewAria', { address: item.address })}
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
                  aria-label={t('mailbox.exportAria', {
                    address: item.address,
                  })}
                  aria-busy={exportingId === item.id}
                  disabled={Boolean(exportingId)}
                  onClick={() => void exportMbox(item)}
                />
                <IconButton
                  size="small"
                  icon={RiDeleteBinLine}
                  aria-label={t('mailbox.deleteAria', {
                    address: item.address,
                  })}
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
          <h2 className="text-title-2-medium text-text-primary">
            {t('mailbox.heading')}
          </h2>
          <p className="mt-1 text-body-regular text-text-secondary">
            {t('mailbox.description')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="small"
            variant="secondary"
            leadingIcon={RiRefreshLine}
            onClick={() => void query.refetch()}
          >
            {t('mailbox.refresh')}
          </Button>
          <Button
            size="small"
            leadingIcon={RiAddLine}
            onClick={() => setCreateOpen(true)}
          >
            {t('mailbox.newMailbox')}
          </Button>
        </div>
      </div>

      {query.isLoading ? (
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> {t('mailbox.loading')}
        </div>
      ) : null}

      {query.isError ? (
        <ErrorState
          compact
          title={t('mailbox.loadFailed')}
          error={query.error}
          onRetry={() => void query.refetch()}
          className="py-4"
        />
      ) : null}

      {uncertainQuery.data && uncertainQuery.data.length > 0 ? (
        <PageSection
          title={t('mailbox.uncertainTitle', {
            count: uncertainQuery.data.length,
          })}
          description={t('mailbox.uncertainDescription')}
        >
          <div className="flex flex-col gap-2">
            {uncertainQuery.data.map((item) => (
              <div
                key={item.requestId}
                className="flex flex-col gap-1 rounded-xl border border-border-button-default px-3 py-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-body-medium text-text-primary">
                    {item.subject || t('mailbox.noSubject')}
                  </span>
                  <time className="text-caption-1-regular text-text-tertiary">
                    {formatDateTime(item.updatedAt, i18n.language)}
                  </time>
                </div>
                <p className="break-all text-caption-1-regular text-text-secondary">
                  {item.mailboxAddress} →
                  {item.to.join(', ') || t('mailbox.noRecipient')}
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
        title={t('mailbox.permanentTitle', { count: permanent.length })}
        description={t('mailbox.permanentDescription')}
      >
        {renderList(permanent, t('mailbox.noPermanent'))}
      </PageSection>

      <PageSection
        title={t('mailbox.tempTitle', { count: temp.length })}
        description={t('mailbox.tempDescription', {
          ttl: formatTtl(site.tempTtlMinutes, t),
        })}
      >
        {renderList(temp, t('mailbox.noTemp'))}
      </PageSection>

      {agent.length > 0 ? (
        <PageSection
          title={t('mailbox.agentTitle', { count: agent.length })}
          description={t('mailbox.agentDescription')}
        >
          {renderList(agent, t('mailbox.noTemp'))}
        </PageSection>
      ) : null}

      {query.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            size="small"
            variant="secondary"
            onClick={() => void query.fetchNextPage()}
            disabled={query.isFetchingNextPage}
          >
            {query.isFetchingNextPage
              ? t('mailbox.loading')
              : t('mailbox.loadMore')}
          </Button>
        </div>
      ) : null}

      <CreateMailboxModal isOpen={createOpen} onOpenChange={setCreateOpen} />

      <Modal
        isOpen={Boolean(editingSender)}
        onOpenChange={(open) => {
          if (!open) setEditingSender(null)
        }}
        size="sm"
      >
        {(renderProps) => (
          <>
            <ModalHeader
              title={t('mailbox.senderNameTitle')}
              description={t('mailbox.senderNameDescription', {
                address: editingSender?.address ?? '',
              })}
              icon={RiEditLine}
            />
            <ModalBody>
              <Input
                label={t('mailbox.senderNameLabel')}
                placeholder={defaultSenderName}
                value={senderName}
                onChange={setSenderName}
                maxLength={MAILBOX_SENDER_NAME_MAX_LENGTH}
                autoComplete="off"
                hint={t('mailbox.senderNameHint', {
                  name: defaultSenderName,
                })}
              />
            </ModalBody>
            <ModalFooter>
              <Button variant="secondary" onClick={renderProps.close}>
                {t('common:actions.cancel')}
              </Button>
              <Button
                onClick={() => void saveSenderName()}
                disabled={savingSender}
              >
                {savingSender ? t('mailbox.saving') : t('mailbox.save')}
              </Button>
            </ModalFooter>
          </>
        )}
      </Modal>

      <ConfirmDeleteDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('mailbox.deleteTitle')}
        description={
          deleting
            ? t('mailbox.deleteConfirm', { address: deleting.address })
            : ''
        }
        pendingLabel={t('mailbox.deleting')}
        onConfirm={remove}
      />
    </div>
  )
}
