import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiDeleteBinLine, RiFileCopyLine, RiKey2Line } from '@remixicon/react'

import { Chip } from '#/components/base/badges/chip'
import { Button } from '#/components/base/buttons/button'
import { CloseButton } from '#/components/base/buttons/close-button'
import { Input } from '#/components/base/input/input'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { PageSection } from '#/components/application/ui/page-section'
import { authClient } from '#/lib/auth-client'
import { formatDateTime } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { localizeError } from '#/i18n/errors'

interface ApiKeyRow {
  id: string
  name?: string | null
  start?: string | null
  createdAt?: string | Date | null
  lastRequest?: string | Date | null
  enabled?: boolean | null
  metadata?: unknown
}

function isAgentScopedKey(metadata: unknown): boolean {
  if (typeof metadata === 'string') {
    try {
      return isAgentScopedKey(JSON.parse(metadata))
    } catch {
      return false
    }
  }
  return Boolean(
    metadata &&
    typeof metadata === 'object' &&
    (metadata as { scope?: unknown }).scope === 'agent',
  )
}

interface ApiKeyClient {
  list: () => Promise<{
    data?: { apiKeys?: ApiKeyRow[] }
    error?: { message?: string }
  }>
  create: (input: { name: string }) => Promise<{
    data?: { key?: string; id?: string }
    error?: { message?: string }
  }>
  delete: (input: {
    keyId: string
  }) => Promise<{ error?: { message?: string } }>
}

function apiKeyClient() {
  return (authClient as unknown as { apiKey: ApiKeyClient }).apiKey
}

function timeOf(value: string | Date | null | undefined): number | null {
  if (!value) return null
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? time : null
}

export function ApiKeyPanel() {
  const { t, i18n } = useTranslation('developer')
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [newKey, setNewKey] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<ApiKeyRow | null>(null)

  const keysQuery = useQuery({
    queryKey: queryKeys.apiKeys,
    queryFn: async () => {
      const result = await apiKeyClient().list()
      if (result.error) {
        throw new Error(localizeError(t, result.error))
      }
      return result.data?.apiKeys ?? []
    },
  })

  async function createKey() {
    if (creating) return
    setCreating(true)
    try {
      const label = name.trim() || 'default'
      // 限流参数是 server-only 字段,由服务端插件统一配置(120 次/分钟)
      const result = await apiKeyClient().create({ name: label })
      if (result.error || !result.data?.key) {
        const message = result.error?.message ?? t('apiKey.createFailed')
        toast.error(
          /SESSION_NOT_FRESH|fresh/i.test(message)
            ? t('apiKey.sessionNotFresh')
            : message,
        )
        return
      }
      const key = result.data.key
      setNewKey(key)
      setName('')
      // 立即把新 Key 追加到列表,而不是等下一次整页刷新
      queryClient.setQueryData<ApiKeyRow[]>(queryKeys.apiKeys, (old) => [
        {
          id: result.data?.id ?? key,
          name: label,
          start: key.slice(0, 6),
          createdAt: new Date(),
          enabled: true,
        },
        ...(old ?? []),
      ])
      toast.success(t('apiKey.created'))
    } catch {
      toast.error(t('apiKey.createFailedNetwork'))
    } finally {
      setCreating(false)
    }
  }

  async function copyKey() {
    if (!newKey) return
    try {
      await navigator.clipboard.writeText(newKey)
      toast.success(t('apiKey.copied'))
    } catch {
      toast.error(t('apiKey.copyFailed'))
    }
  }

  async function revokeKey() {
    if (!revoking) return
    let result: Awaited<ReturnType<ReturnType<typeof apiKeyClient>['delete']>>
    try {
      result = await apiKeyClient().delete({ keyId: revoking.id })
    } catch {
      toast.error(t('apiKey.deleteFailedNetwork'))
      throw new Error('API key deletion request failed')
    }
    if (result.error) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    queryClient.setQueryData<ApiKeyRow[]>(queryKeys.apiKeys, (old) =>
      (old ?? []).filter((item) => item.id !== revoking.id),
    )
    setRevoking(null)
    toast.success(t('apiKey.revoked'))
  }

  const keys = keysQuery.data ?? []

  return (
    <PageSection title="API Key" description={t('apiKey.description')}>
      <div className="flex flex-wrap items-end gap-3">
        <Input
          label={t('apiKey.name')}
          placeholder={t('apiKey.namePlaceholder')}
          value={name}
          onChange={setName}
          className="max-w-xs"
          inputDir="ltr"
          autoCorrect="off"
          spellCheck="false"
        />
        <Button
          leadingIcon={RiKey2Line}
          onClick={() => void createKey()}
          disabled={creating}
        >
          {creating ? t('apiKey.creating') : t('apiKey.create')}
        </Button>
      </div>

      {newKey ? (
        <div className="mt-3 rounded-xl border border-accent-200 bg-accent-50 p-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-caption-1-regular text-accent-800">
                {t('apiKey.saveNow')}
              </p>
              <code
                className="mt-1 block break-all font-mono text-caption-1-medium text-accent-900"
                dir="ltr"
              >
                {newKey}
              </code>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                size="xs"
                variant="secondary"
                leadingIcon={RiFileCopyLine}
                onClick={() => void copyKey()}
              >
                {t('apiKey.copy')}
              </Button>
              <CloseButton
                size="xs"
                aria-label={t('apiKey.closeAria')}
                onClick={() => setNewKey(null)}
              />
            </div>
          </div>
        </div>
      ) : null}

      <div className="mt-4 flex flex-col gap-2">
        {keysQuery.isLoading ? (
          <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
            <Spinner className="size-4" /> {t('apiKey.loading')}
          </div>
        ) : null}

        {keysQuery.isError ? (
          <ErrorState
            compact
            title={t('apiKey.loadFailedTitle')}
            error={keysQuery.error}
            onRetry={() => void keysQuery.refetch()}
            className="py-4"
          />
        ) : null}

        {!keysQuery.isLoading && !keysQuery.isError && keys.length === 0 ? (
          <p className="text-caption-1-regular text-text-tertiary">
            {t('apiKey.empty')}
          </p>
        ) : null}

        {keys.map((key) => {
          const created = timeOf(key.createdAt)
          const lastUsed = timeOf(key.lastRequest)
          return (
            <div
              key={key.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="truncate text-body-medium text-text-primary">
                  {key.name || t('apiKey.unnamed')}
                </span>
                {isAgentScopedKey(key.metadata) ? (
                  <Chip color="purple" variant="caption">
                    Agent
                  </Chip>
                ) : null}
                <Chip color="gray" variant="caption">
                  {key.start ?? '...'}
                </Chip>
                {key.enabled === false ? (
                  <Chip color="yellow" variant="caption">
                    {t('apiKey.disabled')}
                  </Chip>
                ) : null}
                <span className="text-caption-1-regular text-text-tertiary">
                  {created
                    ? t('apiKey.createdOn', {
                        time: formatDateTime(created, i18n.language),
                      })
                    : t('apiKey.createdUnknown')}
                  {' · '}
                  {lastUsed
                    ? t('apiKey.lastUsed', {
                        time: formatDateTime(lastUsed, i18n.language),
                      })
                    : t('apiKey.neverUsed')}
                </span>
              </div>
              <Button
                size="small"
                variant="ghost"
                aria-label={t('apiKey.revokeAria', {
                  name: key.name || 'API Key',
                })}
                onClick={() => setRevoking(key)}
              >
                <RiDeleteBinLine className="size-4" aria-hidden />
              </Button>
            </div>
          )
        })}
      </div>

      <AlertDialog
        isOpen={Boolean(revoking)}
        onOpenChange={(open) => {
          if (!open) setRevoking(null)
        }}
        title={t('apiKey.revokeTitle')}
        description={
          revoking
            ? t('apiKey.revokeConfirm', {
                name: revoking.name || t('apiKey.unnamed'),
              })
            : ''
        }
        confirmLabel={t('apiKey.revoke')}
        cancelLabel={t('apiKey.cancel')}
        pendingLabel={t('apiKey.revoking')}
        onConfirm={revokeKey}
      />
    </PageSection>
  )
}
