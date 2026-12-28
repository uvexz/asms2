import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'
import { adminCreateProviderFn, adminDiscoverProviderDomainsFn } from '#/server/fns/admin'

import { PROVIDER_KINDS } from './constants'
import type { DiscoveredDomain, ProviderKind } from './constants'
import { localizeError } from '#/i18n/errors'
import { ProviderGuideEntry } from './guide/provider-guide-modal'


export function AddProviderModal({
  open,
  onOpenChange,
  onCreated,
  onDiscovered,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (provider: {
    id: string
    kind: ProviderKind
    label: string
  }) => void
  onDiscovered: (
    providerId: string,
    providerLabel: string,
    domains: DiscoveredDomain[],
  ) => void
}) {
  const { t } = useTranslation('admin')
  const [kind, setKind] = useState<ProviderKind>('resend')
  const [label, setLabel] = useState('Resend')
  const [apiKey, setApiKey] = useState('')
  const [accountId, setAccountId] = useState('')
  const [apiBaseUrl, setApiBaseUrl] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'saving' | 'discovering'>('idle')

  const meta =
    PROVIDER_KINDS.find((item) => item.id === kind) ?? PROVIDER_KINDS[0]
  const needsApiKey = meta.needsApiKey !== false
  const allowsBaseUrl = meta.allowsBaseUrl !== false
  const canSend = meta.canSend !== false
  const hasDomainApi = meta.domainApi !== false

  function changeKind(next: ProviderKind) {
    const found = PROVIDER_KINDS.find((item) => item.id === next)
    if (!found) return
    // 名称还是预设值时跟着切换，用户改过就保留
    if (PROVIDER_KINDS.some((item) => item.name === label)) {
      setLabel(found.name)
    }
    if (found.canSend === false) setIsDefault(false)
    setKind(next)
  }

  async function submit() {
    if (needsApiKey && !apiKey.trim()) {
      toast.error(t('providers.apiKeyRequired'))
      return
    }
    if (meta.needsAccountId && !accountId.trim()) {
      toast.error(t('providers.accountIdRequired', { label: meta.label }))
      return
    }
    if (allowsBaseUrl && meta.needsBaseUrl && !apiBaseUrl.trim()) {
      toast.error(t('providers.baseUrlRequired'))
      return
    }
    const providerLabel = label.trim() || meta.name
    setPhase('saving')
    try {
      const result = await adminCreateProviderFn({
        data: {
          kind,
          label: providerLabel,
          ...(needsApiKey ? { apiKey: apiKey.trim() } : {}),
          accountId: meta.needsAccountId ? accountId.trim() : null,
          apiBaseUrl: allowsBaseUrl ? apiBaseUrl.trim() || null : null,
          isDefaultForSend: canSend ? isDefault : false,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }

      toast.success(t('providers.added'))
      setApiKey('')
      setAccountId('')
      setApiBaseUrl('')

      // Cloudflare Email Routing 等无域名 API 或需要先同步配置的服务商（VPS Agent）：
      // 保存即完成基础配置，直接关闭弹窗并把下一步交给外层。
      if (!hasDomainApi || meta.skipAutoDiscover) {
        onOpenChange(false)
        onCreated({
          id: result.data.id,
          kind,
          label: providerLabel,
        })
        return
      }

      onCreated({
        id: result.data.id,
        kind,
        label: providerLabel,
      })

      // 保存成功后立刻按账号读一次域名，失败不阻塞服务商创建
      setPhase('discovering')
      const discovered = await adminDiscoverProviderDomainsFn({
        data: { providerConfigId: result.data.id },
      })
      onOpenChange(false)

      if (!discovered.ok) {
        toast.error(t('providers.discoverFailedShort', { message: discovered.error.message }))
        return
      }
      onDiscovered(result.data.id, providerLabel, discovered.data.domains)
    } catch {
      toast.error(t('providers.saveFailedNetwork'))
    } finally {
      setPhase('idle')
    }
  }

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      {(renderProps) => (
        <>
          <ModalHeader
            title={t('providers.addTitle')}
            description={
              needsApiKey
                ? t('providers.addDesc')
                : t('providers.addDescNoKey')
            }
          />
          <ModalBody className="flex flex-col gap-4">
            <Select
              label={t('providers.type')}
              selectedKey={kind}
              onSelectionChange={(key) => changeKind(key as ProviderKind)}
            >
              {PROVIDER_KINDS.map((item) => (
                <SelectItem key={item.id} id={item.id}>
                  {item.label}
                </SelectItem>
              ))}
            </Select>
            <Input label={t('providers.name')} value={label} onChange={setLabel} />
            {needsApiKey ? (
              <Input
                label="API Key"
                placeholder={
                  meta.keyPlaceholderKey
                    ? t(meta.keyPlaceholderKey)
                    : meta.keyPlaceholder
                }
                type="password"
                value={apiKey}
                onChange={setApiKey}
                inputDir="ltr"
                hint={t('providers.keyHint')}
              />
            ) : null}
            {meta.needsAccountId ? (
              <Input
                label="Account ID"
                placeholder="00000000-0000-0000-0000-000000000000"
                value={accountId}
                onChange={setAccountId}
                inputDir="ltr"
                hint={t('providers.accountIdHint')}
              />
            ) : null}
            {allowsBaseUrl ? (
              <Input
                label="API Base URL"
                placeholder="https://mail.example.com"
                value={apiBaseUrl}
                onChange={setApiBaseUrl}
                inputDir="ltr"
                hint={
                  meta.baseUrlHintKey
                    ? t(meta.baseUrlHintKey)
                    : meta.needsBaseUrl
                      ? t('providers.resendBaseUrlHint')
                      : t('providers.optionalBaseUrlHint')
                }
              />
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 flex-1 text-caption-1-regular text-text-tertiary">
                {t(meta.hintKey)}
              </p>
              <ProviderGuideEntry
                initialKind={kind}
                label={t('providers.viewGuide')}
                context={{ apiBaseUrl }}
              />
            </div>
            {canSend ? (
              <label className="flex items-center justify-between gap-2">
                <span className="text-body-regular text-text-secondary">
                  {t('providers.setDefault')}
                </span>
                <Switch isSelected={isDefault} onChange={setIsDefault} />
              </label>
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              {t('providers.cancel')}
            </Button>
            <Button onClick={submit} disabled={phase !== 'idle'}>
              {phase === 'saving'
                ? t('providers.creating')
                : phase === 'discovering'
                  ? t('providers.syncing')
                  : t('providers.save')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}
