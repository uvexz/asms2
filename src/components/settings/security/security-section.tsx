import { useEffect, useState } from 'react'
import { getRouteApi } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiDeleteBinLine, RiFingerprintLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Divider } from '#/components/base/divider/divider'
import { Input } from '#/components/base/input/input'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { PageSection } from '#/components/application/ui/page-section'
import { ErrorState } from '#/components/application/errors/error-state'
import { authClient } from '#/lib/auth-client'
import { loginConfigQuery } from '#/lib/api'
import { usePowHeaders } from '#/lib/pow-client'

const routeApi = getRouteApi('/settings/security')

/* ---------------------------------------------------------- login & security */

interface PasskeyRow {
  id: string
  name?: string | null
  createdAt?: string | Date | null
}

export function SecuritySection() {
  const { t, i18n } = useTranslation('settings')
  // 重发验证邮件很少用到，点按钮时再现算，不在打开设置页时占 CPU
  const pow = usePowHeaders(false)
  const authQuery = useQuery(loginConfigQuery)
  const { session } = routeApi.useRouteContext()
  const passkeyEnabled = authQuery.data?.passkey.enabled ?? false
  const verificationRequired =
    authQuery.data?.emailPassword.verificationRequired ?? false
  const canVerifyEmail = session?.canVerifyEmail ?? verificationRequired

  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([])
  const [loading, setLoading] = useState(false)
  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)
  const [sending, setSending] = useState(false)
  const [supported, setSupported] = useState(true)
  const [passkeyError, setPasskeyError] = useState<unknown>(null)
  const [deleting, setDeleting] = useState<PasskeyRow | null>(null)

  useEffect(() => {
    setSupported(
      typeof window !== 'undefined' &&
        typeof window.PublicKeyCredential !== 'undefined' &&
        Boolean(window.isSecureContext),
    )
  }, [])

  async function loadPasskeys() {
    setLoading(true)
    setPasskeyError(null)
    try {
      const result = await authClient.passkey.listUserPasskeys()
      if (result.error) {
        setPasskeyError(
          new Error(result.error.message ?? t('security.passkeyReadFailed')),
        )
        return
      }
      setPasskeys(result.data)
    } catch (error) {
      setPasskeyError(error)
      toast.error(t('security.passkeyReadFailedNetwork'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (passkeyEnabled) void loadPasskeys()
  }, [passkeyEnabled])

  async function addPasskey() {
    if (adding) return
    setAdding(true)
    try {
      const result = await authClient.passkey.addPasskey({
        name: name.trim() || undefined,
      })
      if (result.error) {
        const message = result.error.message ?? t('security.passkeyAddFailed')
        toast.error(
          /SESSION_NOT_FRESH|fresh/i.test(message)
            ? t('security.passkeySessionNotFresh')
            : message,
        )
        return
      }
      toast.success(t('security.passkeyAdded'))
      setName('')
      await loadPasskeys()
    } catch {
      toast.error(t('security.passkeyAddFailedNetwork'))
    } finally {
      setAdding(false)
    }
  }

  async function removePasskey(row: PasskeyRow) {
    let result: Awaited<ReturnType<typeof authClient.passkey.deletePasskey>>
    try {
      result = await authClient.passkey.deletePasskey({ id: row.id })
    } catch {
      toast.error(t('security.passkeyDeleteFailedNetwork'))
      throw new Error('Passkey deletion request failed')
    }
    if (result.error) {
      toast.error(result.error.message ?? t('security.passkeyDeleteFailed'))
      throw new Error(result.error.message ?? t('security.passkeyDeleteFailed'))
    }
    setPasskeys((prev) => prev.filter((item) => item.id !== row.id))
    setDeleting(null)
    toast.success(t('security.passkeyDeleted'))
  }

  async function resendVerification() {
    if (sending) return
    setSending(true)
    try {
      const { error } = await authClient.sendVerificationEmail({
        email: session?.email ?? '',
        callbackURL: '/verify-email?verified=1',
        fetchOptions: { headers: await pow.getHeaders() },
      })
      if (error) {
        toast.error(t('security.verifySendFailed'))
        return
      }
      toast.success(t('security.verifySent'))
    } catch {
      toast.error(t('security.verifySendFailedNetwork'))
    } finally {
      setSending(false)
    }
  }

  if (authQuery.isLoading) {
    return (
      <PageSection
        title={t('security.loginSecurity')}
        description={t('security.loadingMethods')}
      >
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> {t('security.loading')}
        </div>
      </PageSection>
    )
  }

  return (
    <PageSection
      title={t('security.loginSecurity')}
      description={t('security.loginSecurityDesc')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-body-regular text-text-primary">
            {t('security.emailVerification')}
          </span>
          <Chip color={session?.emailVerified ? 'lime' : 'yellow'}>
            {session?.emailVerified
              ? t('security.verified')
              : t('security.unverified')}
          </Chip>
        </div>
        {canVerifyEmail && !session?.emailVerified ? (
          <Button
            size="small"
            variant="secondary"
            onClick={() => void resendVerification()}
            disabled={sending}
          >
            {sending ? t('security.sending') : t('security.sendVerification')}
          </Button>
        ) : null}
      </div>
      {!verificationRequired && !canVerifyEmail ? (
        <p className="mt-1 text-caption-1-regular text-text-tertiary">
          {t('security.notRequired')}
        </p>
      ) : !verificationRequired && canVerifyEmail && !session?.emailVerified ? (
        <p className="mt-1 text-caption-1-regular text-text-tertiary">
          {t('security.bootstrapHint')}
        </p>
      ) : null}

      <div className="my-4">
        <Divider />
      </div>

      <div className="flex items-center gap-2">
        <RiFingerprintLine
          className="size-4 text-foreground-icon-primary"
          aria-hidden
        />
        <span className="text-body-regular text-text-primary">Passkey</span>
      </div>

      {!passkeyEnabled ? (
        <p className="mt-2 text-caption-1-regular text-text-tertiary">
          {t('security.passkeyDisabled')}
        </p>
      ) : !supported ? (
        <p className="mt-2 text-caption-1-regular text-text-tertiary">
          {t('security.passkeyUnsupported')}
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Input
              label={t('security.passkeyName')}
              placeholder="MacBook Touch ID"
              value={name}
              onChange={setName}
              className="max-w-xs"
              autoCorrect="off"
              spellCheck="false"
            />
            <Button
              leadingIcon={RiFingerprintLine}
              onClick={() => void addPasskey()}
              disabled={adding}
            >
              {adding ? t('security.passkeyWaiting') : t('security.addPasskey')}
            </Button>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            {loading ? (
              <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
                <Spinner className="size-4" /> {t('security.loading')}
              </div>
            ) : null}
            {!loading && passkeyError ? (
              <ErrorState
                compact
                error={passkeyError}
                title={t('security.passkeyLoadFailed')}
                onRetry={() => void loadPasskeys()}
              />
            ) : null}
            {!loading && !passkeyError && passkeys.length === 0 ? (
              <p className="text-caption-1-regular text-text-tertiary">
                {t('security.passkeyEmpty')}
              </p>
            ) : null}
            {passkeys.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-body-medium text-text-primary">
                    {item.name || 'Passkey'}
                  </p>
                  {item.createdAt ? (
                    <p className="text-caption-1-regular text-text-tertiary">
                      {t('security.passkeyBoundOn', {
                        date: new Date(item.createdAt).toLocaleDateString(
                          i18n.language,
                        ),
                      })}
                    </p>
                  ) : null}
                </div>
                <Button
                  size="small"
                  variant="ghost"
                  aria-label={t('security.passkeyDeleteAria', {
                    name: item.name || '',
                  })}
                  onClick={() => setDeleting(item)}
                >
                  <RiDeleteBinLine className="size-4" aria-hidden />
                </Button>
              </div>
            ))}
          </div>
        </>
      )}

      <AlertDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('security.passkeyDeleteTitle')}
        description={
          deleting
            ? t('security.passkeyDeleteConfirm', {
                name: deleting.name || 'Passkey',
              })
            : ''
        }
        confirmLabel={t('security.passkeyDelete')}
        cancelLabel={t('security.passkeyCancel')}
        pendingLabel={t('security.passkeyDeleting')}
        onConfirm={async () => {
          if (deleting) await removePasskey(deleting)
        }}
      />
    </PageSection>
  )
}
