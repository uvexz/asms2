import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RiAddLine,
  RiBookOpenLine,
  RiCloudLine,
  RiCodeSSlashLine,
  RiDeleteBinLine,
  RiEditLine,
  RiKey2Line,
  RiRefreshLine,
  RiServerLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Switch } from '#/components/base/switch/switch'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { CopyButton } from '#/components/application/ui/copy-button'
import { EmptyHint, PageSection } from '#/components/admin/ui'
import {
  adminDeleteProviderFn,
  adminDeleteWebhookFn,
  adminDiscoverProviderDomainsFn,
  adminImportProviderDomainsFn,
  adminListProvidersFn,
  adminListWebhooksFn,
  adminUpdateProviderFn,
  adminUpdateWebhookFn,
} from '#/server/fns/admin'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'

import {
  AddProviderModal,
  AddWebhookModal,
  CloudflareWorkerModal,
  DiscoveryModal,
  EditProviderModal,
  EditWebhookModal,
  VpsAgentModal,
} from '#/components/admin/providers/provider-modals'
import type {
  DiscoveredDomain,
  DiscoveryState,
  ProviderKind,
  ProviderRow,
  WebhookRow,
} from '#/components/admin/providers/constants'
import {
  ProviderGuideEntry,
  ProviderGuideModal,
} from '#/components/admin/providers/guide/provider-guide-modal'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'

export const Route = createFileRoute('/admin/providers')({
  head: pageHead('admin:providers.pageTitle'),
  component: AdminProviders,
})

function AdminProviders() {
  const { t } = useTranslation('admin')
  const queryClient = useQueryClient()
  const [providerOpen, setProviderOpen] = useState(false)
  const [webhookOpen, setWebhookOpen] = useState(false)
  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null)
  const [discoveringId, setDiscoveringId] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [deletingProvider, setDeletingProvider] = useState<ProviderRow | null>(
    null,
  )
  const [deletingWebhook, setDeletingWebhook] = useState<WebhookRow | null>(
    null,
  )
  const [editingProvider, setEditingProvider] = useState<ProviderRow | null>(
    null,
  )
  const [editingWebhook, setEditingWebhook] = useState<WebhookRow | null>(null)
  const [workerProvider, setWorkerProvider] = useState<{
    id: string
    label: string
  } | null>(null)
  const [vpsProvider, setVpsProvider] = useState<Pick<
    ProviderRow,
    'id' | 'label' | 'externalAccountId'
  > | null>(null)
  const [guideKind, setGuideKind] = useState<ProviderKind | null>(null)

  const providers = useQuery({
    queryKey: queryKeys.admin.providers,
    queryFn: async () => unwrap(await adminListProvidersFn()),
  })
  const webhooks = useQuery({
    queryKey: queryKeys.admin.webhooks,
    queryFn: async () => unwrap(await adminListWebhooksFn()),
  })

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.providers })
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.webhooks })
  }

  async function setDefault(id: string, value: boolean) {
    setPendingId(id)
    const result = await adminUpdateProviderFn({
      data: { id, isDefaultForSend: value },
    })
    setPendingId(null)
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    await refresh()
  }

  async function toggleWebhook(item: WebhookRow, enabled: boolean) {
    // 乐观更新：Turso 延迟下开关不会停在原位
    queryClient.setQueryData<WebhookRow[]>(queryKeys.admin.webhooks, (old) =>
      old
        ? old.map((row) => (row.id === item.id ? { ...row, enabled } : row))
        : old,
    )
    const result = await adminUpdateWebhookFn({
      data: { id: item.id, enabled },
    })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      queryClient.setQueryData<WebhookRow[]>(queryKeys.admin.webhooks, (old) =>
        old
          ? old.map((row) =>
              row.id === item.id ? { ...row, enabled: item.enabled } : row,
            )
          : old,
      )
      return
    }
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.webhooks })
  }

  async function removeProvider() {
    if (!deletingProvider) return
    const result = await adminDeleteProviderFn({
      data: { id: deletingProvider.id },
    })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('providers.deleted'))
    setDeletingProvider(null)
    await refresh()
  }

  async function removeWebhook() {
    if (!deletingWebhook) return
    const result = await adminDeleteWebhookFn({
      data: { id: deletingWebhook.id },
    })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('providers.webhookDeleted'))
    setDeletingWebhook(null)
    await refresh()
  }

  function openDiscovery(
    providerId: string,
    providerLabel: string,
    domains: DiscoveredDomain[],
  ) {
    if (domains.length === 0) {
      toast.info(t('providers.noNewDomains', { provider: providerLabel }))
      return
    }
    setDiscovery({
      providerId,
      providerLabel,
      domains,
      selected: domains.map((item) => item.providerDomainId),
    })
  }

  async function discover(providerId: string, providerLabel: string) {
    setDiscoveringId(providerId)
    const result = await adminDiscoverProviderDomainsFn({
      data: { providerConfigId: providerId },
    })
    setDiscoveringId(null)
    if (!result.ok) {
      toast.error(
        t('providers.discoverFailed', {
          message: localizeError(t, result.error),
        }),
      )
      return
    }
    openDiscovery(providerId, providerLabel, result.data.domains)
  }

  function toggleDiscovered(id: string, selected: boolean) {
    setDiscovery((prev) =>
      prev
        ? {
            ...prev,
            selected: selected
              ? Array.from(new Set([...prev.selected, id]))
              : prev.selected.filter((item) => item !== id),
          }
        : prev,
    )
  }

  function toggleAllDiscovered(selected: boolean) {
    setDiscovery((prev) =>
      prev
        ? {
            ...prev,
            selected: selected
              ? prev.domains.map((item) => item.providerDomainId)
              : [],
          }
        : prev,
    )
  }

  async function importSelected() {
    if (!discovery || discovery.selected.length === 0) return
    setImporting(true)
    const result = await adminImportProviderDomainsFn({
      data: {
        providerConfigId: discovery.providerId,
        providerDomainIds: discovery.selected,
      },
    })
    setImporting(false)
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    toast.success(t('providers.imported', { count: result.data.imported }))
    setDiscovery(null)
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.domains })
  }

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title={t('providers.title')}
        description={t('providers.description')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              leadingIcon={RiBookOpenLine}
              onClick={() => setGuideKind(providers.data?.[0]?.kind ?? 'vps')}
            >
              {t('providers.guideButton')}
            </Button>
            <Button
              leadingIcon={RiAddLine}
              onClick={() => setProviderOpen(true)}
            >
              {t('providers.addProvider')}
            </Button>
          </div>
        }
      >
        {providers.isLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="size-5" />
          </div>
        ) : null}
        {providers.isError ? (
          <ErrorState
            error={providers.error}
            title={t('providers.listLoadFailed')}
            onRetry={() => void providers.refetch()}
          />
        ) : null}
        {!providers.isLoading &&
        !providers.isError &&
        (providers.data ?? []).length === 0 ? (
          <EmptyHint>{t('providers.empty')}</EmptyHint>
        ) : null}

        <div className="flex flex-col gap-3">
          {(providers.data ?? []).map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-button-default p-4"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="flex size-9 items-center justify-center rounded-xl bg-accent-50 text-accent-700">
                  {item.kind === 'cloudflare' ? (
                    <RiCloudLine className="size-4" aria-hidden />
                  ) : (
                    <RiKey2Line className="size-4" aria-hidden />
                  )}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-body-medium text-text-primary">
                    {item.label}
                  </p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {item.apiKeyLast4
                      ? t('providers.kindLine', {
                          kind: item.kind,
                          last4: item.apiKeyLast4,
                        })
                      : t('providers.kindLineNoKey', { kind: item.kind })}
                    {[
                      item.capabilities.send ? t('providers.capSend') : null,
                      item.capabilities.receive
                        ? t('providers.capReceive')
                        : null,
                      item.capabilities.domainApi
                        ? t('providers.capDomain')
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' / ')}
                  </p>
                </div>
                <Chip color={item.status === 'active' ? 'lime' : 'rose'}>
                  {item.status}
                </Chip>
                {item.isDefaultForSend ? (
                  <Chip color="blue">{t('providers.defaultSend')}</Chip>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {item.capabilities.domainApi ? (
                  <Button
                    size="small"
                    variant="secondary"
                    leadingIcon={RiRefreshLine}
                    onClick={() => void discover(item.id, item.label)}
                    disabled={discoveringId === item.id}
                  >
                    {discoveringId === item.id
                      ? t('providers.reading')
                      : t('providers.discoverDomains')}
                  </Button>
                ) : null}
                {item.capabilities.send ? (
                  <label className="flex items-center gap-2 text-caption-1-regular text-text-secondary">
                    {t('providers.defaultSend')}
                    <Switch
                      isSelected={item.isDefaultForSend}
                      isDisabled={pendingId === item.id}
                      onChange={(value) => {
                        void setDefault(item.id, value).catch(() => undefined)
                      }}
                    />
                  </label>
                ) : null}
                {item.kind === 'cloudflare' ? (
                  <Button
                    size="small"
                    variant="secondary"
                    leadingIcon={RiCodeSSlashLine}
                    onClick={() =>
                      setWorkerProvider({ id: item.id, label: item.label })
                    }
                  >
                    {t('providers.cloudflareWorkerButton')}
                  </Button>
                ) : null}
                {item.kind === 'vps' ? (
                  <Button
                    size="small"
                    variant="secondary"
                    leadingIcon={RiServerLine}
                    onClick={() => setVpsProvider(item)}
                  >
                    {t('providers.vpsDeployButton')}
                  </Button>
                ) : null}
                <ProviderGuideEntry
                  initialKind={item.kind}
                  size="small"
                  variant="ghost"
                  label={t('providers.viewGuide')}
                  context={{
                    apiBaseUrl: item.apiBaseUrl,
                    publicHostname:
                      item.kind === 'vps' ? item.externalAccountId : null,
                  }}
                />
                <Button
                  size="small"
                  variant="secondary"
                  leadingIcon={RiEditLine}
                  onClick={() => setEditingProvider(item)}
                >
                  {t('providers.edit')}
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  aria-label={t('providers.deleteProviderAria', {
                    label: item.label,
                  })}
                  onClick={() => setDeletingProvider(item)}
                >
                  <RiDeleteBinLine className="size-4" aria-hidden />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </PageSection>

      <PageSection
        title={t('providers.webhookTitle')}
        description={t('providers.webhookDescription')}
        actions={
          <Button
            variant="secondary"
            leadingIcon={RiAddLine}
            onClick={() => setWebhookOpen(true)}
          >
            {t('providers.newEndpoint')}
          </Button>
        }
      >
        {webhooks.isLoading ? (
          <div className="flex justify-center py-6">
            <Spinner className="size-5" />
          </div>
        ) : null}
        {webhooks.isError ? (
          <ErrorState
            error={webhooks.error}
            title={t('providers.webhookLoadFailed')}
            onRetry={() => void webhooks.refetch()}
          />
        ) : null}
        {!webhooks.isLoading &&
        !webhooks.isError &&
        (webhooks.data ?? []).length === 0 ? (
          <EmptyHint>{t('providers.webhookEmpty')}</EmptyHint>
        ) : null}

        <div className="flex flex-col gap-4">
          {(webhooks.data ?? []).map((item) => {
            const path = `/api/webhooks/${item.providerKind}/${item.id}`
            return (
              <div
                key={item.id}
                className="rounded-2xl border border-border-button-default p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <p className="min-w-0 break-all text-body-medium text-text-primary">
                      {item.label}
                    </p>
                    <Chip color="gray">{item.providerLabel}</Chip>
                    <Chip color={item.enabled ? 'lime' : 'rose'}>
                      {item.enabled
                        ? t('providers.enabled')
                        : t('providers.disabled')}
                    </Chip>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-caption-1-regular text-text-tertiary">
                      {t('providers.events', { count: item.eventCount })}
                    </span>
                    <label className="flex items-center gap-1.5 text-caption-1-regular text-text-secondary">
                      {t('providers.enable')}
                      <Switch
                        size="sm"
                        isSelected={item.enabled}
                        onChange={(enabled) =>
                          void toggleWebhook(item, enabled)
                        }
                      />
                    </label>
                    <CopyButton
                      text={`${window.location.origin}${path}`}
                      label={t('providers.copyUrl')}
                      successMessage={t('providers.copyUrlSuccess')}
                    />
                    <Button
                      size="small"
                      variant="secondary"
                      leadingIcon={RiEditLine}
                      onClick={() => setEditingWebhook(item)}
                    >
                      {t('providers.edit')}
                    </Button>
                    <Button
                      size="small"
                      variant="ghost"
                      aria-label={t('providers.deleteWebhookAria', {
                        label: item.label,
                      })}
                      onClick={() => setDeletingWebhook(item)}
                    >
                      <RiDeleteBinLine className="size-4" aria-hidden />
                    </Button>
                  </div>
                </div>
                <p className="mt-3 break-all rounded-lg bg-background-tertiary-default px-3 py-2 font-mono text-caption-1-regular text-text-secondary">
                  {path}
                </p>
              </div>
            )
          })}
        </div>
      </PageSection>

      <AddProviderModal
        open={providerOpen}
        onOpenChange={setProviderOpen}
        onCreated={(created) => {
          void refresh()
          if (created.kind === 'cloudflare') {
            setWorkerProvider({ id: created.id, label: created.label })
          }
          if (created.kind === 'vps') {
            setVpsProvider({
              id: created.id,
              label: created.label,
              externalAccountId: null,
            })
          }
        }}
        onDiscovered={openDiscovery}
      />
      <AddWebhookModal
        open={webhookOpen}
        onOpenChange={setWebhookOpen}
        providers={providers.data ?? []}
        onCreated={() => void refresh()}
      />
      <DiscoveryModal
        state={discovery}
        importing={importing}
        onOpenChange={(open) => {
          if (!open) setDiscovery(null)
        }}
        onToggle={toggleDiscovered}
        onToggleAll={toggleAllDiscovered}
        onImport={() => void importSelected()}
      />

      <EditProviderModal
        provider={editingProvider}
        onOpenChange={(open) => {
          if (!open) setEditingProvider(null)
        }}
        onSaved={() => void refresh()}
      />

      <EditWebhookModal
        webhook={editingWebhook}
        onOpenChange={(open) => {
          if (!open) setEditingWebhook(null)
        }}
        onSaved={() => void refresh()}
      />

      <CloudflareWorkerModal
        provider={workerProvider}
        webhooks={webhooks.data ?? []}
        webhooksLoading={webhooks.isLoading}
        onOpenChange={(open) => {
          if (!open) setWorkerProvider(null)
        }}
        onChanged={refresh}
      />

      <VpsAgentModal
        provider={vpsProvider}
        webhooks={webhooks.data ?? []}
        webhooksLoading={webhooks.isLoading}
        onOpenChange={(open) => {
          if (!open) setVpsProvider(null)
        }}
        onChanged={refresh}
      />

      <ProviderGuideModal
        open={guideKind !== null}
        initialKind={guideKind ?? 'vps'}
        onOpenChange={(open) => {
          if (!open) setGuideKind(null)
        }}
      />

      <AlertDialog
        isOpen={Boolean(deletingProvider)}
        onOpenChange={(open) => {
          if (!open) setDeletingProvider(null)
        }}
        title={t('providers.deleteProviderTitle')}
        description={
          deletingProvider
            ? t('providers.deleteProviderConfirm', {
                label: deletingProvider.label,
              })
            : ''
        }
        confirmLabel={t('providers.delete')}
        cancelLabel={t('providers.cancel')}
        pendingLabel={t('providers.deleting')}
        onConfirm={removeProvider}
      />

      <AlertDialog
        isOpen={Boolean(deletingWebhook)}
        onOpenChange={(open) => {
          if (!open) setDeletingWebhook(null)
        }}
        title={t('providers.deleteWebhookTitle')}
        description={
          deletingWebhook
            ? t('providers.deleteWebhookConfirm', {
                label: deletingWebhook.label,
              })
            : ''
        }
        confirmLabel={t('providers.delete')}
        cancelLabel={t('providers.cancel')}
        pendingLabel={t('providers.deleting')}
        onConfirm={removeWebhook}
      />
    </div>
  )
}
