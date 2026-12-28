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
  adminCreateWebhookFn,
  adminSyncVpsProviderFn,
} from '#/server/fns/admin'
import { localizeError } from '#/i18n/errors'

import type { ProviderRow, WebhookRow } from './constants'
import { ProviderGuideEntry } from './guide/provider-guide-modal'

function randomSecret(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * VPS 自建（Go Agent）部署指引与动态配置同步。
 *
 * 签名密钥不落前端：同步时由服务端从加密存储解密后直接通过 HTTPS 推给 Go Agent。
 */
export function VpsAgentModal({
  provider,
  webhooks,
  webhooksLoading,
  onOpenChange,
  onChanged,
}: {
  provider: Pick<ProviderRow, 'id' | 'label' | 'externalAccountId'> | null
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
  const [publicHostname, setPublicHostname] = useState('')
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [origin, setOrigin] = useState('')
  const [syncedUrl, setSyncedUrl] = useState<string | null>(null)

  const endpoints = useMemo(
    () =>
      provider
        ? webhooks.filter((item) => item.providerConfigId === provider.id)
        : [],
    [provider, webhooks],
  )

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  useEffect(() => {
    if (!provider || webhooksLoading) return
    const existing = webhooks.filter(
      (item) => item.providerConfigId === provider.id,
    )
    setSelectedId(existing[0]?.id ?? null)
    setCreateMode(existing.length === 0)
    setEndpointLabel('VPS Agent')
    setSecret(existing.length === 0 ? randomSecret() : '')
    setPublicHostname(provider.externalAccountId ?? '')
    setSyncedUrl(null)
  }, [provider, webhooksLoading])

  async function createEndpoint() {
    if (!provider) return
    const trimmedSecret = secret.trim()
    if (trimmedSecret.length < 8) {
      toast.error(t('providers.cloudflareSecretTooShort'))
      return
    }
    setSaving(true)
    try {
      const result = await adminCreateWebhookFn({
        data: {
          providerConfigId: provider.id,
          label: endpointLabel.trim() || 'VPS Agent',
          signingSecret: trimmedSecret,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(t('providers.webhookCreated'))
      setSecret('')
      setCreateMode(false)
      setSelectedId(result.data.id)
      await onChanged()
    } catch {
      toast.error(t('providers.createFailedNetwork'))
    } finally {
      setSaving(false)
    }
  }

  async function syncConfig() {
    if (!provider || !selectedId) return
    if (!publicHostname.trim()) {
      toast.error(t('providers.vpsPublicHostnameRequired'))
      return
    }
    setSyncing(true)
    try {
      const result = await adminSyncVpsProviderFn({
        data: {
          providerConfigId: provider.id,
          endpointId: selectedId,
          publicHostname: publicHostname.trim(),
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      setSyncedUrl(result.data.webhookUrl)
      toast.success(
        t('providers.vpsSyncSuccess', {
          count: result.data.domainCount,
        }),
      )
      await onChanged()
    } catch {
      toast.error(t('providers.saveFailedNetwork'))
    } finally {
      setSyncing(false)
    }
  }

  const releaseBase =
    'https://github.com/uvexz/asms2/releases/latest/download'
  const pkgName = 'asms2-vps-agent-linux-amd64'
  const installCmd = [
    '(',
    '  set -euo pipefail',
    `  PKG=${pkgName}`,
    `  BASE=${releaseBase}`,
    '  TMP_DIR="$(mktemp -d)"',
    '  trap "rm -rf $TMP_DIR" EXIT',
    '  cd "$TMP_DIR"',
    '  curl -fsSLO "$BASE/$PKG.tar.gz"',
    '  curl -fsSLO "$BASE/SHA256SUMS"',
    '  grep "  $PKG.tar.gz$" SHA256SUMS | sha256sum -c -',
    '  sudo mkdir -p /opt/asms2-vps',
    '  sudo tar -xzf "$PKG.tar.gz" -C /opt/asms2-vps --strip-components=1',
    '  cd /opt/asms2-vps',
    '  sudo ./install.sh',
    ')',
  ].join('\n')

  const envSnippet = [
    '# 编辑：sudoedit /etc/asms2-vps/env（修改后需执行 sudo systemctl restart asms2-vps-agent）',
    'ASMS_VPS_API_TOKEN=<填上方服务商的 API Key>',
    'ASMS_VPS_LISTEN=127.0.0.1:8080',
    'ASMS_VPS_SMTP_LISTEN=:25',
    'ASMS_VPS_DATA_DIR=/var/lib/asms2-vps',
    '# 可选：入站 STARTTLS 证书（须先复制到 /var/lib/asms2-vps/tls/ 并 chown asms2-vps、chmod 0600，不要直接用 /etc/letsencrypt/live）',
    '# ASMS_VPS_TLS_CERT=/var/lib/asms2-vps/tls/fullchain.pem',
    '# ASMS_VPS_TLS_KEY=/var/lib/asms2-vps/tls/privkey.pem',
  ].join('\n')

  const caddySnippet = [
    'mail-api.example.com {',
    '    reverse_proxy 127.0.0.1:8080',
    '}',
  ].join('\n')

  return (
    <Modal isOpen={Boolean(provider)} onOpenChange={onOpenChange} size="xl">
      {({ close }) => (
        <>
          <ModalHeader
            title={t('providers.vpsTitle', { provider: provider?.label ?? '' })}
            description={t('providers.vpsDesc')}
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
                  <Button
                    onClick={() => void createEndpoint()}
                    disabled={saving}
                  >
                    {saving
                      ? t('providers.creating2')
                      : t('providers.cloudflareCreateEndpoint')}
                  </Button>
                </div>
              </div>
            ) : null}

            {!webhooksLoading && !createMode ? (
              <>
                <p className="text-caption-1-regular text-text-tertiary">
                  {t('providers.vpsSecretPushedNote')}
                </p>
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
                {endpoints.length > 0 ? (
                  <Button
                    size="small"
                    variant="secondary"
                    className="self-start"
                    onClick={() => setCreateMode(true)}
                  >
                    {t('providers.newEndpoint')}
                  </Button>
                ) : null}

                <Input
                  label={t('providers.vpsPublicHostnameLabel')}
                  placeholder="mail.example.com"
                  value={publicHostname}
                  onChange={setPublicHostname}
                  inputDir="ltr"
                  hint={t('providers.vpsPublicHostnameHint')}
                />

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-button-default bg-background-secondary-default p-4">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-caption-1-semibold text-text-primary">
                      {t('providers.vpsWebhookUrlLabel')}
                    </span>
                    <code
                      dir="ltr"
                      className="break-all font-mono text-caption-1-regular text-text-secondary"
                    >
                      {syncedUrl ??
                        (selectedId
                          ? `${origin}/api/webhooks/vps/${selectedId}`
                          : '')}
                    </code>
                    {!syncedUrl ? (
                      <span className="text-caption-1-regular text-text-tertiary">
                        {t('providers.vpsCallbackPreviewHint')}
                      </span>
                    ) : null}
                  </div>
                  <Button
                    onClick={() => void syncConfig()}
                    disabled={syncing || !selectedId}
                  >
                    {syncing
                      ? t('providers.vpsSyncing')
                      : t('providers.vpsSyncButton')}
                  </Button>
                </div>

                <p className="text-caption-1-regular text-text-secondary">
                  {t('providers.vpsStepHint')}
                </p>
              </>
            ) : null}

            <div className="flex flex-col gap-3 rounded-2xl border border-border-button-default p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-body-medium text-text-primary">
                  {t('providers.vpsDeployTitle')}
                </p>
                <ProviderGuideEntry
                  initialKind="vps"
                  variant="secondary"
                  size="xs"
                  label={t('providers.viewVpsFullGuide')}
                />
              </div>
              <ol className="flex list-decimal flex-col gap-1.5 ps-4 text-caption-1-regular text-text-secondary">
                <li>{t('providers.vpsDeployStep1')}</li>
                <li>{t('providers.vpsDeployStep2')}</li>
                <li>{t('providers.vpsDeployStep3')}</li>
              </ol>

              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-caption-1-semibold text-text-primary">
                    {t('providers.vpsInstallCmdLabel')}
                  </span>
                  <CopyButton text={installCmd} size="xs" label={t('providers.vpsCopyLabel')} />
                </div>
                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded-xl border border-separator-border bg-background-secondary-default p-3 font-mono text-caption-1-regular whitespace-pre text-text-secondary"
                >
                  {installCmd}
                </pre>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-caption-1-semibold text-text-primary">
                    {t('providers.vpsEnvLabel')}
                  </span>
                  <CopyButton text={envSnippet} size="xs" label={t('providers.vpsCopyLabel')} />
                </div>
                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded-xl border border-separator-border bg-background-secondary-default p-3 font-mono text-caption-1-regular whitespace-pre text-text-secondary"
                >
                  {envSnippet}
                </pre>
                <p className="text-caption-1-regular text-text-tertiary">
                  {t('providers.vpsEnvHint')}
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-caption-1-semibold text-text-primary">
                    HTTPS API（Caddy）
                  </span>
                  <CopyButton text={caddySnippet} size="xs" label={t('providers.vpsCopyLabel')} />
                </div>
                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded-xl border border-separator-border bg-background-secondary-default p-3 font-mono text-caption-1-regular whitespace-pre text-text-secondary"
                >
                  {caddySnippet}
                </pre>
              </div>
            </div>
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
