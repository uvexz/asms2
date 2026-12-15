import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiAddLine, RiForbidLine, RiRefreshLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import {
  EmptyHint,
  PageSection,
} from '#/components/application/ui/page-section'
import { formatDateTime, unwrap } from '#/lib/api'
import { localizeError } from '#/i18n/errors'
import { queryKeys } from '#/lib/query-keys'
import {
  addBlockEntryFn,
  listBlockEntriesFn,
  removeBlockEntryFn,
} from '#/server/fns/mail'
import type { BlockEntryView, BlockKind } from '#/server/mail/blocklist'
import type { TranslationKey } from '#/i18n/types'

const KIND_KEYS: Record<BlockKind, TranslationKey<'settings'>> = {
  address: 'blocklist.kindAddress',
  domain: 'blocklist.kindDomain',
  pattern: 'blocklist.kindPattern',
}

function formatMatch(kind: BlockKind, value: string) {
  return kind === 'domain' ? `@${value}` : value
}

function labelOf(entry: BlockEntryView) {
  return formatMatch(entry.kind, entry.value)
}

export function BlocklistSection() {
  const { t, i18n } = useTranslation('settings')
  const queryClient = useQueryClient()
  const [value, setValue] = useState('')
  const [removing, setRemoving] = useState<BlockEntryView | null>(null)

  const query = useQuery({
    queryKey: queryKeys.blocklist,
    queryFn: async () => unwrap(await listBlockEntriesFn()),
    staleTime: 10_000,
  })

  const addMutation = useMutation({
    mutationFn: async (input: { value: string }) =>
      unwrap(await addBlockEntryFn({ data: input })),
    onSuccess: (result) => {
      setValue('')
      toast.success(
        !result.created
          ? t('blocklist.alreadyBlocked', { value: labelOf(result.entry) })
          : result.trashedCount > 0
            ? t('blocklist.blockedWithCount', {
                value: labelOf(result.entry),
                count: result.trashedCount,
              })
            : t('blocklist.blocked', { value: labelOf(result.entry) }),
      )
      void queryClient.invalidateQueries({ queryKey: queryKeys.blocklist })
      void queryClient.invalidateQueries({ queryKey: queryKeys.mailboxes })
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages.all })
    },
    onError: (error: Error) => toast.error(localizeError(t, error)),
  })

  const removeMutation = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await removeBlockEntryFn({ data: { id } })),
  })

  function submit() {
    const trimmed = value.trim()
    if (!trimmed) {
      toast.error(t('blocklist.pleaseEnter'))
      return
    }
    addMutation.mutate({ value: trimmed })
  }

  async function remove(entry: BlockEntryView) {
    try {
      await removeMutation.mutateAsync(entry.id)
    } catch (error) {
      toast.error(localizeError(t, error))
      throw error
    }
    toast.success(t('blocklist.unblocked', { value: labelOf(entry) }))
    setRemoving(null)
    void queryClient.invalidateQueries({ queryKey: queryKeys.blocklist })
  }

  const entries = query.data ?? []

  return (
    <>
      <PageSection
        title={t('blocklist.title')}
        description={t('blocklist.description')}
      >
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end gap-3">
            <Input
              label={t('blocklist.valueLabel')}
              placeholder={t('blocklist.valuePlaceholder')}
              value={value}
              onChange={setValue}
              className="min-w-0 flex-1 basis-64 max-w-md"
              inputDir="ltr"
              autoCorrect="off"
              spellCheck="false"
            />
            <Button
              leadingIcon={RiAddLine}
              onClick={submit}
              disabled={addMutation.isPending}
            >
              {addMutation.isPending
                ? t('blocklist.adding')
                : t('blocklist.add')}
            </Button>
          </div>
          <p className="text-pretty text-caption-1-regular text-text-tertiary">
            {t('blocklist.matchHint')}
          </p>
        </div>
      </PageSection>

      <PageSection
        title={t('blocklist.entriesTitle')}
        description={t('blocklist.entriesDesc')}
        actions={
          <Button
            size="small"
            variant="secondary"
            leadingIcon={RiRefreshLine}
            onClick={() => void query.refetch()}
          >
            {t('blocklist.refresh')}
          </Button>
        }
      >
        {query.isLoading ? (
          <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
            <Spinner className="size-4" /> {t('blocklist.loading')}
          </div>
        ) : null}

        {query.isError ? (
          <ErrorState
            compact
            title={t('blocklist.loadFailed')}
            error={query.error}
            onRetry={() => void query.refetch()}
            className="py-4"
          />
        ) : null}

        {query.isSuccess && entries.length === 0 ? (
          <EmptyHint>{t('blocklist.empty')}</EmptyHint>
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
                    <Chip color="gray">{t(KIND_KEYS[entry.kind])}</Chip>
                  </div>
                  <span className="text-caption-1-regular text-text-tertiary">
                    {t('blocklist.blockedOn', {
                      time: formatDateTime(entry.createdAt, i18n.language),
                    })}
                  </span>
                </div>
                <Button
                  size="small"
                  variant="ghost"
                  aria-label={t('blocklist.unblockAria', {
                    value: labelOf(entry),
                  })}
                  onClick={() => setRemoving(entry)}
                >
                  {t('blocklist.unblock')}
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
        title={t('blocklist.unblockTitle')}
        icon={RiForbidLine}
        variant="default"
        description={
          removing
            ? t('blocklist.unblockConfirm', { value: labelOf(removing) })
            : ''
        }
        confirmLabel={t('blocklist.unblock')}
        cancelLabel={t('blocklist.cancel')}
        pendingLabel={t('blocklist.unblocking')}
        onConfirm={async () => {
          if (removing) await remove(removing)
        }}
      />
    </>
  )
}
