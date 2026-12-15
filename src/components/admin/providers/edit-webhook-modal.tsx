import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'
import { adminUpdateWebhookFn } from '#/server/fns/admin'

import type { WebhookRow } from './constants'
import { localizeError } from '#/i18n/errors'


export function EditWebhookModal({
  webhook,
  onOpenChange,
  onSaved,
}: {
  webhook: WebhookRow | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const { t } = useTranslation('admin')
  const [label, setLabel] = useState('')
  const [secret, setSecret] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!webhook) return
    setLabel(webhook.label)
    setSecret('')
    setEnabled(webhook.enabled)
  }, [webhook])

  async function submit() {
    if (!webhook) return
    if (!label.trim()) {
      toast.error(t('providers.nameRequired'))
      return
    }
    setSaving(true)
    const result = await adminUpdateWebhookFn({
      data: {
        id: webhook.id,
        label: label.trim(),
        enabled,
        ...(secret.trim() ? { signingSecret: secret.trim() } : {}),
      },
    })
    setSaving(false)
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    toast.success(t('providers.webhookUpdated'))
    setSecret('')
    onOpenChange(false)
    onSaved()
  }

  return (
    <Modal
      isOpen={Boolean(webhook)}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
    >
      {({ close }) => (
        <>
          <ModalHeader
            title={t('providers.editWebhookTitle')}
            description={t('providers.editWebhookDesc')}
          />
          <ModalBody className="flex flex-col gap-4">
            <Input label={t('providers.name')} value={label} onChange={setLabel} />
            <Input
              label={t('providers.signingSecret')}
              type="password"
              placeholder={webhook?.hasSecret ? t('providers.secretSavedHint') : ''}
              value={secret}
              onChange={setSecret}
              inputDir="ltr"
            />
            <label className="flex items-center justify-between gap-2">
              <span className="text-body-regular text-text-secondary">
                {t('providers.enableEndpoint')}
              </span>
              <Switch isSelected={enabled} onChange={setEnabled} />
            </label>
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
