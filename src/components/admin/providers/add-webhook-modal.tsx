import { useTranslation } from 'react-i18next'
import { useEffect, useRef, useState } from 'react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { Divider } from '#/components/base/divider/divider'
import { CopyButton } from '#/components/application/ui/copy-button'
import { adminCreateWebhookFn, adminReserveWebhookIdFn } from '#/server/fns/admin'
import { localizeError } from '#/i18n/errors'
import { PROVIDER_KINDS } from './constants'
import type { ProviderKind } from './constants'
import { ProviderGuideEntry } from './guide/provider-guide-modal'



export function AddWebhookModal({
  open,
  onOpenChange,
  providers,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  providers: { id: string; label: string; kind: string }[]
  onCreated: () => void
}) {
  const { t } = useTranslation('admin')
  const [providerId, setProviderId] = useState<string | null>(null)
  const [label, setLabel] = useState(t('providers.webhookDefaultLabel'))
  const [secret, setSecret] = useState('')
  const [loading, setLoading] = useState(false)
  // 打开弹窗先向服务端预生成一个端点 ID:服务商控制台要求先填回调地址,
  // 而签名密钥要等那边创建完才能拿到,所以这里只展示地址、不落库。
  const [reservedId, setReservedId] = useState<string | null>(null)
  const [reserving, setReserving] = useState(false)
  const [reserveError, setReserveError] = useState<string | null>(null)
  const [reserveAttempt, setReserveAttempt] = useState(0)
  const [origin, setOrigin] = useState('')
  // 关掉再快速打开时,丢弃上一次仍在途的预生成结果
  const reserveRequest = useRef(0)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  useEffect(() => {
    if (!open) return
    const request = ++reserveRequest.current
    setReservedId(null)
    setReserveError(null)
    setReserving(true)
    void (async () => {
      const result = await adminReserveWebhookIdFn()
      if (reserveRequest.current !== request) return
      setReserving(false)
      if (!result.ok) {
        setReserveError(localizeError(t, result.error))
        return
      }
      setReservedId(result.data.id)
    })()
  }, [open, reserveAttempt])

  const selectedKind =
    providers.find((item) => item.id === providerId)?.kind ?? 'resend'
  const isCloudflare = selectedKind === 'cloudflare'
  const callbackUrl =
    reservedId && providerId
      ? `${origin}/api/webhooks/${selectedKind}/${reservedId}`
      : ''
  const secretHint =
    selectedKind === 'ahasend'
      ? t('providers.secretHintAha')
      : selectedKind === 'unitpost'
        ? t('providers.secretHintUnitPost')
        : selectedKind === 'groundmail'
          ? t('providers.secretHintGroundmail')
          : selectedKind === 'mailtrap'
            ? t('providers.secretHintMailtrap')
            : selectedKind === 'plunk'
              ? t('providers.secretHintPlunk')
              : selectedKind === 'reloop'
                ? t('providers.secretHintReloop')
                : selectedKind === 'cloudflare'
                  ? t('providers.secretHintCloudflare')
                  : selectedKind === 'vps'
                    ? t('providers.secretHintVps')
                    : t('providers.secretHintResend')

  async function submit() {
    if (!providerId || !secret.trim()) {
      toast.error(t('providers.webhookSelectRequired'))
      return
    }
    if (!reservedId) {
      toast.error(t('providers.webhookAddressPending'))
      return
    }
    setLoading(true)
    try {
      const result = await adminCreateWebhookFn({
        data: {
          id: reservedId,
          providerConfigId: providerId,
          label: label.trim() || t('providers.webhookDefaultLabel'),
          signingSecret: secret.trim(),
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(t('providers.webhookCreated'))
      setSecret('')
      onCreated()
      onOpenChange(false)
    } catch {
      toast.error(t('providers.createFailedNetwork'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      {(renderProps) => (
        <>
          <ModalHeader
            title={t('providers.newWebhookTitle')}
            description={
              isCloudflare
                ? t('providers.newWebhookDescCloudflare')
                : t('providers.newWebhookDesc')
            }
          />
          <ModalBody className="flex flex-col gap-4">
            <Select
              label={t('providers.provider')}
              placeholder={t('providers.selectProvider')}
              selectedKey={providerId}
              onSelectionChange={(key) => setProviderId(String(key))}
            >
              {providers.map((item) => (
                <SelectItem key={item.id} id={item.id} textValue={item.label}>
                  {item.label}
                </SelectItem>
              ))}
            </Select>
            <Input label={t('providers.name')} value={label} onChange={setLabel} />
            <div className="flex flex-col gap-2 rounded-lg bg-background-secondary-default px-3 py-2">
              <span className="text-caption-1-regular text-text-tertiary">
                {isCloudflare
                  ? t('providers.callbackAddressCloudflare')
                  : t('providers.callbackAddress')}
              </span>
              {reservedId ? (
                providerId ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <code
                      dir="ltr"
                      className="min-w-0 break-all font-mono text-caption-1-medium text-text-secondary"
                    >
                      {callbackUrl}
                    </code>
                    <CopyButton
                      text={callbackUrl}
                      size="xs"
                      successMessage={t('providers.callbackCopySuccess')}
                    />
                  </div>
                ) : (
                  <p className="text-caption-1-regular text-text-tertiary">
                    {t('providers.selectProviderToShow')}
                  </p>
                )
              ) : reserving ? (
                <span className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
                  <Spinner className="size-4" />
                  {t('providers.generating')}
                </span>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-caption-1-regular text-text-error-primary">
                    {reserveError ?? t('providers.generateFailed')}
                  </span>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => setReserveAttempt((value) => value + 1)}
                  >
                    {t('providers.retry')}
                  </Button>
                </div>
              )}
            </div>
            <Input
              label={t('providers.signingSecret')}
              placeholder="whsec_..."
              type="password"
              value={secret}
              onChange={setSecret}
              inputDir="ltr"
              hint={secretHint}
            />
            <Divider />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 flex-1 text-caption-1-regular text-text-tertiary">
                {t('providers.eventsHint')}
              </p>
              <ProviderGuideEntry
                initialKind={
                  PROVIDER_KINDS.some((item) => item.id === selectedKind)
                    ? (selectedKind as ProviderKind)
                    : 'resend'
                }
                label={t('providers.viewWebhookGuide')}
              />
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              {t('providers.cancel')}
            </Button>
            <Button onClick={submit} disabled={loading || !reservedId}>
              {loading ? t('providers.creating2') : t('providers.save')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}
