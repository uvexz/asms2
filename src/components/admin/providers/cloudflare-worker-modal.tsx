import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { CopyButton } from '#/components/application/ui/copy-button'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'
import {
  adminCreateWebhookFn,
  adminGenerateCloudflareWorkerFn,
} from '#/server/fns/admin'
import { localizeError } from '#/i18n/errors'

import type { WebhookRow } from './constants'

type WorkerCodeResult = Extract<
  Awaited<ReturnType<typeof adminGenerateCloudflareWorkerFn>>,
  { ok: true }
>['data']

function randomSecret(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  )
}

/**
 * Cloudflare Email Routing 的 Worker 代码生成弹窗。
 *
 * Worker 代码里不包含签名密钥：管理员在创建端点时填写密钥，再把它配置成
 * Cloudflare Worker 的 Secret 环境变量 ASMS_WEBHOOK_SECRET。服务端只返回
 * 代码与回调地址，不回显密钥。
 */
export function CloudflareWorkerModal({
  provider,
  webhooks,
  webhooksLoading,
  onOpenChange,
  onChanged,
}: {
  provider: { id: string; label: string } | null
  webhooks: WebhookRow[]
  webhooksLoading: boolean
  onOpenChange: (open: boolean) => void
  onChanged: () => Promise<void>
}) {
  const { t } = useTranslation('admin')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [createMode, setCreateMode] = useState(false)
  const [endpointLabel, setEndpointLabel] = useState('')
  const [secret, setSecret] = useState('')
  const [createdSecret, setCreatedSecret] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [data, setData] = useState<WorkerCodeResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [requestNonce, setRequestNonce] = useState(0)
  const fade = useScrollFade()

  const endpoints = useMemo(
    () =>
      provider
        ? webhooks.filter((item) => item.providerConfigId === provider.id)
        : [],
    [provider, webhooks],
  )

  // 每次打开弹窗时重新初始化：有端点就直接选用第一个，没有就创建端点。
  // 这里刻意不依赖端点列表，避免创建端点后的刷新把已选中的端点重置掉。
  useEffect(() => {
    if (!provider || webhooksLoading) return
    const existing = webhooks.filter(
      (item) => item.providerConfigId === provider.id,
    )
    setSelectedId(existing[0]?.id ?? null)
    setCreateMode(existing.length === 0)
    setEndpointLabel(t('providers.cloudflareEndpointDefaultLabel'))
    setSecret(existing.length === 0 ? randomSecret() : '')
    setCreatedSecret(null)
    setData(null)
    setError(null)
    setRequestNonce(0)
    fade.reset()
  }, [provider?.id, webhooksLoading])

  useEffect(() => {
    if (!provider || createMode || !selectedId) {
      setData(null)
      setError(null)
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    setData(null)
    void adminGenerateCloudflareWorkerFn({
      data: {
        providerConfigId: provider.id,
        endpointId: selectedId,
      },
    })
      .then((result) => {
        if (cancelled) return
        setLoading(false)
        if (!result.ok) {
          setError(localizeError(t, result.error))
          return
        }
        setData(result.data)
        fade.reset()
      })
      .catch(() => {
        if (cancelled) return
        setLoading(false)
        setError(t('providers.saveFailedNetwork'))
      })
    return () => {
      cancelled = true
    }
  }, [provider?.id, selectedId, createMode, requestNonce])

  async function createEndpoint() {
    if (!provider) return
    const trimmedSecret = secret.trim()
    if (!trimmedSecret) {
      toast.error(t('providers.cloudflareSecretRequired'))
      return
    }
    if (trimmedSecret.length < 8) {
      toast.error(t('providers.cloudflareSecretTooShort'))
      return
    }
    setSaving(true)
    try {
      const result = await adminCreateWebhookFn({
        data: {
          providerConfigId: provider.id,
          label:
            endpointLabel.trim() ||
            t('providers.cloudflareEndpointDefaultLabel'),
          signingSecret: trimmedSecret,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      setCreatedSecret(trimmedSecret)
      toast.success(t('providers.webhookCreated'))
      setCreateMode(false)
      setSelectedId(result.data.id)
      void onChanged()
    } catch {
      toast.error(t('providers.createFailedNetwork'))
    } finally {
      setSaving(false)
    }
  }

  const limitMb = data
    ? (data.maxRawBytes / 1_000_000).toLocaleString(undefined, {
        maximumFractionDigits: 1,
      })
    : ''

  return (
    <Modal
      isOpen={Boolean(provider)}
      onOpenChange={onOpenChange}
      size="xl"
    >
      {({ close }) => (
        <>
          <ModalHeader
            title={t('providers.cloudflareTitle', {
              provider: provider?.label ?? '',
            })}
            description={t('providers.cloudflareDesc', {
              provider: provider?.label ?? '',
            })}
          />
          <ModalBody className="flex flex-col gap-4">
            {webhooksLoading ? (
              <div className="flex justify-center py-8">
                <Spinner className="size-5" />
              </div>
            ) : null}

            {!webhooksLoading && createMode ? (
              <div className="flex flex-col gap-3 rounded-2xl border border-border-button-default p-4">
                <p className="text-body-regular text-text-secondary">
                  {t('providers.cloudflareNoEndpoint')}
                </p>
                <Input
                  label={t('providers.cloudflareEndpointLabel')}
                  value={endpointLabel}
                  onChange={setEndpointLabel}
                />
                <Input
                  label={t('providers.cloudflareSecretLabel')}
                  value={secret}
                  onChange={setSecret}
                  inputDir="ltr"
                  hint={t('providers.cloudflareSecretHint')}
                />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() => setSecret(randomSecret())}
                  >
                    {t('providers.cloudflareRegenerateSecret')}
                  </Button>
                  <Button onClick={() => void createEndpoint()} disabled={saving}>
                    {saving
                      ? t('providers.creating2')
                      : t('providers.cloudflareCreateEndpoint')}
                  </Button>
                </div>
              </div>
            ) : null}

            {!webhooksLoading && !createMode ? (
              <>
                {createdSecret ? (
                  <div className="flex flex-col gap-2 rounded-2xl border border-border-button-default bg-background-secondary-default p-4">
                    <p className="text-body-regular text-text-primary">
                      {t('providers.cloudflareSecretCallout', {
                        env: 'ASMS_WEBHOOK_SECRET',
                      })}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code
                        dir="ltr"
                        className="min-w-0 break-all font-mono text-caption-1-medium text-text-secondary"
                      >
                        {createdSecret}
                      </code>
                      <CopyButton
                        text={createdSecret}
                        size="xs"
                        label={t('providers.cloudflareSecretCopy')}
                        successMessage={t('providers.cloudflareSecretCopied')}
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-caption-1-regular text-text-tertiary">
                    {t('providers.cloudflareSecretKnown', {
                      env: 'ASMS_WEBHOOK_SECRET',
                    })}
                  </p>
                )}

                {endpoints.length > 1 ? (
                  <Select
                    label={t('providers.cloudflareEndpointSelect')}
                    selectedKey={selectedId}
                    onSelectionChange={(key) => setSelectedId(String(key))}
                  >
                    {endpoints.map((item) => (
                      <SelectItem key={item.id} id={item.id} textValue={item.label}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </Select>
                ) : null}

                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-caption-1-regular text-text-tertiary">
                    <Spinner className="size-4" />
                    {t('providers.cloudflareGenerating')}
                  </div>
                ) : null}

                {error ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border-error-default p-4">
                    <p className="text-caption-1-regular text-text-error-primary">
                      {t('providers.cloudflareGenerateFailed', {
                        message: error,
                      })}
                    </p>
                    <Button
                      size="small"
                      variant="secondary"
                      onClick={() => setRequestNonce((value) => value + 1)}
                    >
                      {t('providers.retry')}
                    </Button>
                  </div>
                ) : null}

                {data ? (
                  <>
                    {data.endpointEnabled === false ? (
                      <p className="text-caption-1-regular text-text-error-primary">
                        {t('providers.cloudflareEndpointDisabled')}
                      </p>
                    ) : null}
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-caption-1-semibold text-text-primary">
                          {t('providers.cloudflareCodeTitle')}
                        </span>
                        <CopyButton
                          text={data.code}
                          size="xs"
                          label={t('providers.cloudflareCopyCode')}
                          successMessage={t('providers.cloudflareCodeCopied')}
                        />
                      </div>
                      <div className="relative">
                        <pre
                          dir="ltr"
                          onScroll={fade.onScroll}
                          className="max-h-80 overflow-auto rounded-xl border border-separator-border bg-background-secondary-default p-3 font-mono text-caption-1-regular whitespace-pre text-text-secondary"
                        >
                          {data.code}
                        </pre>
                        <ScrollFade
                          progress={fade.progress}
                          surfaceClassName="from-background-secondary-default"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 rounded-2xl border border-border-button-default p-4">
                      <p className="text-caption-1-semibold text-text-primary">
                        {t('providers.cloudflareStepsTitle')}
                      </p>
                      <ol className="flex list-decimal flex-col gap-1.5 ps-4 text-caption-1-regular text-text-secondary">
                        <li>
                          {t('providers.cloudflareStep1', {
                            env: data.secretEnv,
                            url: data.webhookUrl,
                          })}
                        </li>
                        <li>{t('providers.cloudflareStep2')}</li>
                        <li>{t('providers.cloudflareStep3')}</li>
                      </ol>
                      <p className="text-caption-1-regular text-text-tertiary">
                        {t('providers.cloudflareLimitNote', {
                          mb: limitMb,
                        })}
                      </p>
                    </div>
                  </>
                ) : null}
              </>
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={close}>
              {t('providers.close')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}
