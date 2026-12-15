import { useEffect, useState } from 'react'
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
import { toast } from '#/components/base/toast/toast'
import {
  adminCreateLoginMethodFn,
  adminUpdateLoginMethodFn,
} from '#/server/fns/admin'

import { METHOD_META, isOAuth, methodMeta } from './constants'
import type { LoginMethodKind, LoginMethodRow } from './constants'
import { CallbackUrl } from './callback-url'
import { localizeError } from '#/i18n/errors'

export function AddMethodModal({
  open,
  onOpenChange,
  available,
  baseUrl,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  available: LoginMethodKind[]
  baseUrl: string
  onCreated: () => void
}) {
  const { t } = useTranslation('admin')
  const [kind, setKind] = useState<LoginMethodKind>('google')
  const [providerId, setProviderId] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const [issuer, setIssuer] = useState('')
  const [scopes, setScopes] = useState('')
  const [saving, setSaving] = useState(false)

  const fallback: LoginMethodKind | undefined = available.at(0)
  const selected: LoginMethodKind | undefined = available.includes(kind)
    ? kind
    : fallback
  const meta = selected ? methodMeta(selected) : methodMeta('google')
  const isOidc = selected === 'oidc'

  function reset() {
    setProviderId('')
    setDisplayName('')
    setClientId('')
    setSecret('')
    setIssuer('')
    setScopes('')
  }

  async function submit() {
    if (!selected) return
    if (isOAuth(selected)) {
      if (isOidc && !providerId.trim()) {
        toast.error(t('authAdmin.errCallbackId'))
        return
      }
      if (
        isOidc &&
        !/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(providerId)
      ) {
        toast.error(t('authAdmin.errCallbackIdFormat'))
        return
      }
      if (!clientId.trim()) {
        toast.error(t('authAdmin.errClientId'))
        return
      }
      if (!secret.trim()) {
        toast.error(t('authAdmin.errClientSecret'))
        return
      }
      if (isOidc && !issuer.trim()) {
        toast.error(t('authAdmin.errIssuer'))
        return
      }
      if (isOidc && !displayName.trim()) {
        toast.error(t('authAdmin.errName'))
        return
      }
    }

    setSaving(true)
    try {
      const result = await adminCreateLoginMethodFn({
        data: {
          kind: selected,
          providerId: isOidc ? providerId.trim() : undefined,
          displayName: displayName.trim() || undefined,
          clientId: isOAuth(selected) ? clientId.trim() : null,
          clientSecret: isOAuth(selected) ? secret.trim() : undefined,
          issuer: isOidc ? issuer.trim() : null,
          scopes: scopes.trim() || null,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(t('authAdmin.added'))
      reset()
      onOpenChange(false)
      onCreated()
    } catch {
      toast.error(t('authAdmin.savedNetwork'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
      size="md"
    >
      {({ close }) => (
        <>
          <ModalHeader
            title={t('authAdmin.addTitle')}
            description={t('authAdmin.addDesc')}
          />
          <ModalBody className="flex flex-col gap-3">
            <Select
              label={t('authAdmin.type')}
              selectedKey={selected ?? null}
              onSelectionChange={(key) => {
                setKind(key as LoginMethodKind)
                setProviderId('')
              }}
            >
              {available.map((id) => (
                <SelectItem key={id} id={id}>
                  {t(METHOD_META[id].labelKey as never)}
                </SelectItem>
              ))}
            </Select>

            <p className="text-caption-1-regular text-text-tertiary">
              {t(meta.hintKey as never)}
            </p>

            {isOAuth(selected ?? '') ? (
              <>
                {isOidc ? (
                  <>
                    <Input
                      label={t('authAdmin.name')}
                      placeholder={t('authAdmin.namePlaceholder')}
                      value={displayName}
                      onChange={setDisplayName}
                      isRequired
                    />
                    <Input
                      label={t('authAdmin.callbackId')}
                      placeholder={t('authAdmin.callbackIdPlaceholder')}
                      value={providerId}
                      onChange={(value) =>
                        setProviderId(
                          value.toLowerCase().replace(/[^a-z0-9-]/g, ''),
                        )
                      }
                      inputDir="ltr"
                      isRequired
                    />
                    <CallbackUrl
                      providerId={providerId || 'your-id'}
                      baseUrl={baseUrl}
                    />
                    <Input
                      label={t('authAdmin.issuer')}
                      placeholder="https://id.example.com"
                      value={issuer}
                      onChange={setIssuer}
                      inputDir="ltr"
                      hint={t('authAdmin.issuerHint')}
                      isRequired
                    />
                  </>
                ) : null}
                {isOidc ? null : (
                  <CallbackUrl providerId={selected ?? ''} baseUrl={baseUrl} />
                )}
                <Input
                  label={t('authAdmin.clientId')}
                  value={clientId}
                  onChange={setClientId}
                  inputDir="ltr"
                  isRequired
                />
                <Input
                  label={t('authAdmin.clientSecret')}
                  type="password"
                  value={secret}
                  onChange={setSecret}
                  inputDir="ltr"
                  hint={t('authAdmin.clientSecretHint')}
                  isRequired
                />
                <Input
                  label={t('authAdmin.scopes')}
                  placeholder="openid email profile"
                  value={scopes}
                  onChange={setScopes}
                  inputDir="ltr"
                />
              </>
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={close}>
              {t('authAdmin.cancel')}
            </Button>
            <Button onClick={() => void submit()} disabled={saving}>
              {saving ? t('authAdmin.saving') : t('authAdmin.add')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

/* -------------------------------------------------------------- edit modal */

export function EditMethodModal({
  method,
  baseUrl,
  onOpenChange,
  onSaved,
}: {
  method: LoginMethodRow | null
  baseUrl: string
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const { t } = useTranslation('admin')
  const [displayName, setDisplayName] = useState('')
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const [issuer, setIssuer] = useState('')
  const [scopes, setScopes] = useState('')
  const [saving, setSaving] = useState(false)

  const meta = method ? methodMeta(method.kind) : null
  const isOidc = method?.kind === 'oidc'

  useEffect(() => {
    if (!method) return
    setDisplayName(method.displayName)
    setClientId(method.clientId ?? '')
    setIssuer(method.issuer ?? '')
    setScopes(method.scopes ?? '')
    setSecret('')
  }, [method])

  async function submit() {
    if (!method) return
    setSaving(true)
    const result = await adminUpdateLoginMethodFn({
      data: {
        id: method.id,
        displayName: displayName.trim() || undefined,
        clientId: isOAuth(method.kind) ? clientId.trim() || null : undefined,
        clientSecret: secret.trim() || undefined,
        issuer: isOidc ? issuer.trim() || null : undefined,
        scopes: scopes.trim() || null,
      },
    })
    setSaving(false)
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    toast.success(t('authAdmin.updated'))
    setSecret('')
    onOpenChange(false)
    onSaved()
  }

  return (
    <Modal
      isOpen={Boolean(method)}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
      size="md"
    >
      {({ close }) => (
        <>
          <ModalHeader
            title={t('authAdmin.editTitle', {
              name: meta ? t(meta.labelKey as never) : t('authAdmin.empty'),
            })}
            description={t('authAdmin.editDesc')}
          />
          <ModalBody className="flex flex-col gap-3">
            <Input
              label={t('authAdmin.name')}
              value={displayName}
              onChange={setDisplayName}
            />
            {method && isOAuth(method.kind) ? (
              <CallbackUrl providerId={method.providerId} baseUrl={baseUrl} />
            ) : null}
            <Input
              label={t('authAdmin.clientId')}
              value={clientId}
              onChange={setClientId}
              inputDir="ltr"
            />
            <Input
              label={t('authAdmin.clientSecret')}
              type="password"
              placeholder={
                method?.hasSecret ? t('authAdmin.secretSaved') : ''
              }
              value={secret}
              onChange={setSecret}
              inputDir="ltr"
            />
            {isOidc ? (
              <Input
                label={t('authAdmin.issuer')}
                value={issuer}
                onChange={setIssuer}
                inputDir="ltr"
                hint={t('authAdmin.issuerHint')}
              />
            ) : null}
            <Input
              label={t('authAdmin.scopes')}
              value={scopes}
              onChange={setScopes}
              inputDir="ltr"
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={close}>
              {t('authAdmin.cancel')}
            </Button>
            <Button onClick={() => void submit()} disabled={saving}>
              {saving ? t('authAdmin.saving') : t('authAdmin.save')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}
