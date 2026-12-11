import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  RiAddLine,
  RiDeleteBinLine,
  RiEditLine,
  RiKey2Line,
  RiRefreshLine,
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
  DiscoveryModal,
  EditProviderModal,
  EditWebhookModal,
} from '#/components/admin/providers/provider-modals'
import type {
  DiscoveredDomain,
  DiscoveryState,
  ProviderRow,
  WebhookRow,
} from '#/components/admin/providers/constants'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/providers')({
  head: pageHead('发信服务 · 管理后台'),
  component: AdminProviders,
})

function AdminProviders() {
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
      toast.error(result.error.message)
      throw new Error(result.error.message)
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
      toast.error(result.error.message)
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
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    toast.success('服务商已删除')
    setDeletingProvider(null)
    await refresh()
  }

  async function removeWebhook() {
    if (!deletingWebhook) return
    const result = await adminDeleteWebhookFn({
      data: { id: deletingWebhook.id },
    })
    if (!result.ok) {
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    toast.success('Webhook 端点已删除')
    setDeletingWebhook(null)
    await refresh()
  }

  function openDiscovery(
    providerId: string,
    providerLabel: string,
    domains: DiscoveredDomain[],
  ) {
    if (domains.length === 0) {
      toast.info(`${providerLabel} 账号下没有需要添加的新域名`)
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
      toast.error(`发现域名失败：${result.error.message}`)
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
      toast.error(result.error.message)
      return
    }
    toast.success(`已添加 ${result.data.imported} 个域名`)
    setDiscovery(null)
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.domains })
  }

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title="发信服务"
        description="接入第三方邮件服务商以提供发信与收件能力。密钥加密保存，界面仅展示末四位用于核对"
        actions={
          <Button leadingIcon={RiAddLine} onClick={() => setProviderOpen(true)}>
            添加服务商
          </Button>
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
            title="服务商列表加载失败"
            onRetry={() => void providers.refetch()}
          />
        ) : null}
        {!providers.isLoading &&
        !providers.isError &&
        (providers.data ?? []).length === 0 ? (
          <EmptyHint>
            暂未配置邮件服务商，请先添加 Resend、AhaSend、UnitPost
            等任一服务商密钥以启用收发功能
          </EmptyHint>
        ) : null}

        <div className="flex flex-col gap-3">
          {(providers.data ?? []).map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-button-default p-4"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="flex size-9 items-center justify-center rounded-xl bg-accent-50 text-accent-700">
                  <RiKey2Line className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-body-medium text-text-primary">
                    {item.label}
                  </p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {item.kind} · 末四位 {item.apiKeyLast4 ?? '****'} ·{' '}
                    {[
                      item.capabilities.send ? '发件' : null,
                      item.capabilities.receive ? '收件' : null,
                      item.capabilities.domainApi ? '域名 API' : null,
                    ]
                      .filter(Boolean)
                      .join(' / ')}
                  </p>
                </div>
                <Chip color={item.status === 'active' ? 'lime' : 'rose'}>
                  {item.status}
                </Chip>
                {item.isDefaultForSend ? (
                  <Chip color="blue">默认发件</Chip>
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
                    {discoveringId === item.id ? '读取中…' : '发现域名'}
                  </Button>
                ) : null}
                <label className="flex items-center gap-2 text-caption-1-regular text-text-secondary">
                  默认发件
                  <Switch
                    isSelected={item.isDefaultForSend}
                    isDisabled={pendingId === item.id}
                    onChange={(value) => {
                      void setDefault(item.id, value).catch(() => undefined)
                    }}
                  />
                </label>
                <Button
                  size="small"
                  variant="secondary"
                  leadingIcon={RiEditLine}
                  onClick={() => setEditingProvider(item)}
                >
                  编辑
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  aria-label={`删除服务商 ${item.label}`}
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
        title="收件 Webhook"
        description="配置收件回调以接收服务商代收的邮件。新建端点时会先预生成回调地址,先在服务商控制台创建 Webhook,再回来填写签名密钥保存"
        actions={
          <Button
            variant="secondary"
            leadingIcon={RiAddLine}
            onClick={() => setWebhookOpen(true)}
          >
            新建端点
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
            title="Webhook 列表加载失败"
            onRetry={() => void webhooks.refetch()}
          />
        ) : null}
        {!webhooks.isLoading &&
        !webhooks.isError &&
        (webhooks.data ?? []).length === 0 ? (
          <EmptyHint>
            暂未配置收件回调端点。若需接收外部来信，请先新建端点并在服务商控制台完成绑定。
          </EmptyHint>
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
                      {item.enabled ? '启用' : '停用'}
                    </Chip>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-caption-1-regular text-text-tertiary">
                      已收 {item.eventCount} 个事件
                    </span>
                    <label className="flex items-center gap-1.5 text-caption-1-regular text-text-secondary">
                      启用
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
                      label="复制 URL"
                      successMessage="Webhook URL 已复制"
                    />
                    <Button
                      size="small"
                      variant="secondary"
                      leadingIcon={RiEditLine}
                      onClick={() => setEditingWebhook(item)}
                    >
                      编辑
                    </Button>
                    <Button
                      size="small"
                      variant="ghost"
                      aria-label={`删除 Webhook ${item.label}`}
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
        onCreated={() => void refresh()}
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

      <AlertDialog
        isOpen={Boolean(deletingProvider)}
        onOpenChange={(open) => {
          if (!open) setDeletingProvider(null)
        }}
        title="删除服务商"
        description={
          deletingProvider
            ? `确定删除「${deletingProvider.label}」吗？仍有域名绑定时会被拒绝。`
            : ''
        }
        confirmLabel="删除"
        cancelLabel="取消"
        pendingLabel="删除中…"
        onConfirm={removeProvider}
      />

      <AlertDialog
        isOpen={Boolean(deletingWebhook)}
        onOpenChange={(open) => {
          if (!open) setDeletingWebhook(null)
        }}
        title="删除 Webhook 端点"
        description={
          deletingWebhook
            ? `确定删除「${deletingWebhook.label}」吗？删除后该地址立即停止接收事件。`
            : ''
        }
        confirmLabel="删除"
        cancelLabel="取消"
        pendingLabel="删除中…"
        onConfirm={removeWebhook}
      />
    </div>
  )
}
