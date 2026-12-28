import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'
import { adminUpdateProviderFn } from '#/server/fns/admin'

import { providerKindMeta } from './constants'
import type { ProviderRow } from './constants'
import { localizeError } from '#/i18n/errors'
import { ProviderGuideEntry } from './guide/provider-guide-modal'


export function EditProviderModal({
  provider,
  onOpenChange,
  onSaved,
}: {
  provider: ProviderRow | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const { t } = useTranslation('admin')
  const [label, setLabel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [apiBaseUrl, setApiBaseUrl] = useState('')
  const [accountId, setAccountId] = useState('')
  const [status, setStatus] = useState<'active' | 'invalid' | 'disabled'>(
    'active',
  )
  const [isDefault, setIsDefault] = useState(false)
  const [saving, setSaving] = useState(false)
  const meta = provider ? providerKindMeta(provider.kind) : undefined
  const needsApiKey = meta?.needsApiKey !== false
  const allowsBaseUrl = meta?.allowsBaseUrl !== false
  const canSend = meta?.canSend !== false

  useEffect(() => {
    if (!provider) return
    setLabel(provider.label)
    setApiKey('')
    setApiBaseUrl(provider.apiBaseUrl ?? '')
    setAccountId(provider.externalAccountId ?? '')
    setStatus(
      provider.status === 'invalid' || provider.status === 'disabled'
        ? provider.status
        : 'active',
    )
    setIsDefault(provider.isDefaultForSend)
  }, [provider])

  async function submit() {
    if (!provider) return
    if (!label.trim()) {
      toast.error(t('providers.nameRequired'))
      return
    }
    setSaving(true)
    try {
      const result = await adminUpdateProviderFn({
        data: {
          id: provider.id,
          label: label.trim(),
          ...(allowsBaseUrl
            ? { apiBaseUrl: apiBaseUrl.trim() || null }
            : {}),
          ...(meta?.needsAccountId
            ? { accountId: accountId.trim() || null }
            : {}),
          status,
          isDefaultForSend: canSend ? isDefault : false,
          ...(needsApiKey && apiKey.trim()
            ? { apiKey: apiKey.trim() }
            : {}),
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(t('providers.updated'))
      setApiKey('')
      onOpenChange(false)
      onSaved()
    } catch {
      toast.error(t('providers.saveFailedNetwork'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen={Boolean(provider)}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
    >
      {({ close }) => (
        <>
          <ModalHeader
            title={t('providers.editTitle')}
            description={t('providers.editDesc')}
          />
          <ModalBody className="flex flex-col gap-4">
            <Input label={t('providers.name')} value={label} onChange={setLabel} />
            {needsApiKey ? (
              <Input
                label="API Key"
                type="password"
                placeholder={
                  provider?.apiKeyLast4
                    ? t('providers.savedLast4', {
                        last4: provider.apiKeyLast4,
                      })
                    : t('providers.newApiKey')
                }
                value={apiKey}
                onChange={setApiKey}
                inputDir="ltr"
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
                  provider?.kind === 'vps'
                    ? t('providers.vpsBaseUrlHint')
                    : t('providers.optionalDefaultUrl')
                }
              />
            ) : null}
            {meta?.needsAccountId ? (
              <Input
                label="Account ID"
                placeholder={t('providers.accountIdPlaceholder')}
                value={accountId}
                onChange={setAccountId}
                inputDir="ltr"
                hint={t('providers.accountIdHint2')}
              />
            ) : null}
            <Select
              label={t('providers.status')}
              selectedKey={status}
              onSelectionChange={(key) =>
                setStatus(key as 'active' | 'invalid' | 'disabled')
              }
            >
              <SelectItem id="active">{t('providers.statusActive')}</SelectItem>
              <SelectItem id="invalid">{t('providers.statusInvalid')}</SelectItem>
              <SelectItem id="disabled">{t('providers.statusDisabled')}</SelectItem>
            </Select>
            {canSend ? (
              <label className="flex items-center justify-between gap-2">
                <span className="text-body-regular text-text-secondary">
                  {t('providers.setDefault')}
                </span>
                <Switch isSelected={isDefault} onChange={setIsDefault} />
              </label>
            ) : null}
            {provider ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-separator-border bg-background-secondary-default px-3 py-2">
                <span className="text-caption-1-regular text-text-tertiary">
                  {t(meta?.hintKey ?? 'providersAdmin.hintResend')}
                </span>
                <ProviderGuideEntry
                  initialKind={provider.kind}
                  label={t('providers.viewGuide')}
                  context={{
                    apiBaseUrl,
                    publicHostname:
                      provider.kind === 'vps'
                        ? provider.externalAccountId
                        : null,
                  }}
                />
              </div>
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={close}>
              {t('providers.cancel')}
            </Button>
            <Button onClick={() => void submit()} disabled={saving}>
              {saving ? t('providers.saving') : t('providers.save')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}
