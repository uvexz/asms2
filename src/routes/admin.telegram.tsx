import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RiFileCopyLine,
  RiRefreshLine,
  RiSaveLine,
  RiSendPlaneLine,
  RiTelegram2Line,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { Switch } from '#/components/base/switch/switch'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { KeyValue, PageSection } from '#/components/admin/ui'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import {
  adminDeleteTelegramWebhookFn,
  adminGetTelegramFn,
  adminRegisterTelegramWebhookFn,
  adminSaveTelegramFn,
  adminTestTelegramFn,
} from '#/server/fns/telegram'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'

export const Route = createFileRoute('/admin/telegram')({
  head: pageHead('admin:telegramAdmin.pageTitle'),
  component: AdminTelegram,
})

function AdminTelegram() {
  const { t, i18n } = useTranslation('admin')
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.admin.telegram,
    queryFn: async () => unwrap(await adminGetTelegramFn()),
  })

  const [enabled, setEnabled] = useState(false)
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)

  useEffect(() => {
    if (query.data) setEnabled(query.data.enabled)
  }, [query.data])

  const data = query.data

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('telegramAdmin.copied'))
    } catch {
      toast.error(t('telegramAdmin.copyFailed'))
    }
  }

  async function save(options: { regenerateSecret?: boolean } = {}) {
    setSaving(true)
    const result = await adminSaveTelegramFn({
      data: {
        enabled,
        ...(token.trim() ? { botToken: token.trim() } : {}),
        ...(options.regenerateSecret ? { regenerateSecret: true } : {}),
      },
    })
    setSaving(false)
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    setToken('')
    queryClient.setQueryData(queryKeys.admin.telegram, result.data)
    toast.success(t('telegramAdmin.saved'))
  }

  async function registerWebhook() {
    setBusy('register')
    const result = await adminRegisterTelegramWebhookFn()
    setBusy(null)
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      await query.refetch()
      return
    }
    toast.success(t('telegramAdmin.registered'))
    await query.refetch()
  }

  async function removeWebhook() {
    setBusy('remove')
    const result = await adminDeleteTelegramWebhookFn()
    setBusy(null)
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    toast.success(t('telegramAdmin.removed'))
    await query.refetch()
  }

  async function sendTest() {
    setBusy('test')
    const result = await adminTestTelegramFn()
    setBusy(null)
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    toast.success(t('telegramAdmin.testSent', { count: result.data.sent }))
  }

  if (query.isError) {
    return (
      <ErrorState
        error={query.error}
        title={t('telegramAdmin.loadFailed')}
        onRetry={() => void query.refetch()}
      />
    )
  }

  if (!data) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="size-6" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title={t('telegramAdmin.botTitle')}
        description={t('telegramAdmin.botDesc')}
        actions={
          <Button
            leadingIcon={RiSaveLine}
            onClick={() => void save()}
            disabled={saving}
          >
            {saving ? t('telegramAdmin.saving') : t('telegramAdmin.saveConfig')}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <Switch isSelected={enabled} onChange={setEnabled}>
              {t('telegramAdmin.enableBot')}
            </Switch>
            <Chip color={data.enabled ? 'lime' : 'gray'}>
              {data.enabled
                ? t('telegramAdmin.enabled')
                : t('telegramAdmin.disabled')}
            </Chip>
            {data.botUsername ? (
              <span className="text-caption-1-regular text-text-tertiary">
                {t('telegramAdmin.botLabel')}
                <span dir="ltr">@{data.botUsername}</span>
                {data.botId ? ` (id ${data.botId})` : ''}
              </span>
            ) : null}
          </div>

          <Input
            label="Bot Token"
            type="password"
            placeholder="123456789:AA..."
            value={token}
            onChange={setToken}
            inputDir="ltr"
            hint={
              data.hasToken
                ? t('telegramAdmin.tokenSaved', {
                    last4: data.tokenLast4 ?? '****',
                  })
                : t('telegramAdmin.tokenHint')
            }
          />

          {data.lastError ? (
            <div className="rounded-xl border border-border-error-default bg-status-rose-background px-3 py-2">
              <p className="text-caption-1-regular text-status-rose-text">
                {t('telegramAdmin.lastError')}
                {data.lastErrorAt
                  ? ` (${formatDateTime(data.lastErrorAt, i18n.language)})`
                  : ''}
                : {data.lastError}
              </p>
            </div>
          ) : null}
        </div>
      </PageSection>

      <PageSection
        title={t('telegramAdmin.webhookTitle')}
        description={t('telegramAdmin.webhookDesc')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              size="small"
              variant="secondary"
              leadingIcon={RiRefreshLine}
              onClick={() => void registerWebhook()}
              disabled={busy !== null}
            >
              {busy === 'register'
                ? t('telegramAdmin.registering')
                : t('telegramAdmin.register')}
            </Button>
            <Button
              size="small"
              variant="secondary"
              leadingIcon={RiSendPlaneLine}
              onClick={() => void sendTest()}
              disabled={busy !== null}
            >
              {busy === 'test'
                ? t('telegramAdmin.sending')
                : t('telegramAdmin.sendTest')}
            </Button>
            <Button
              size="small"
              variant="ghost"
              onClick={() => void removeWebhook()}
              disabled={busy !== null || !data.webhookUrl}
            >
              {t('telegramAdmin.unregister')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-1">
          <KeyValue
            label={t('telegramAdmin.expectedUrl')}
            value={
              data.expectedUrl ? (
                <span className="font-mono text-caption-1-medium" dir="ltr">
                  {data.expectedUrl}
                </span>
              ) : (
                t('telegramAdmin.notConfigured')
              )
            }
          />
          <KeyValue
            label={t('telegramAdmin.registeredLabel')}
            value={
              data.webhookUrl ? (
                <span className="font-mono text-caption-1-medium" dir="ltr">
                  {data.webhookUrl}
                </span>
              ) : (
                t('telegramAdmin.notRegistered')
              )
            }
          />
          <KeyValue
            label={t('telegramAdmin.registeredAt')}
            value={
              data.webhookSetAt
                ? formatDateTime(data.webhookSetAt, i18n.language)
                : '—'
            }
          />
          <KeyValue
            label={t('telegramAdmin.secretLast4')}
            value={data.webhookSecretLast4 ?? t('telegramAdmin.notGenerated')}
          />
        </div>

        {!data.expectedUrl ? (
          <p className="mt-3 text-caption-1-regular text-status-orange-text">
            {t('telegramAdmin.siteUrlHint')}
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="small"
            variant="ghost"
            onClick={() => setConfirmReset(true)}
            disabled={saving}
          >
            {t('telegramAdmin.resetSecret')}
          </Button>
          <span className="text-caption-1-regular text-text-tertiary">
            {t('telegramAdmin.resetHint')}
          </span>
        </div>
      </PageSection>

      <PageSection
        title={t('telegramAdmin.stepsTitle')}
        description={t('telegramAdmin.stepsDesc')}
      >
        <ol className="flex list-decimal flex-col gap-2 ps-5 text-caption-1-regular text-text-secondary">
          <li>{t('telegramAdmin.step1')}</li>
          <li>{t('telegramAdmin.step2')}</li>
          <li>{t('telegramAdmin.step3')}</li>
          <li>{t('telegramAdmin.step4')}</li>
          <li>{t('telegramAdmin.step5')}</li>
          <li>{t('telegramAdmin.step6')}</li>
        </ol>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            size="small"
            variant="secondary"
            leadingIcon={RiFileCopyLine}
            onClick={() => void copy(data.webhookPath)}
          >
            {t('telegramAdmin.copyPath')}
          </Button>
          <span
            className="min-w-0 break-all font-mono text-caption-1-regular text-text-tertiary"
            dir="ltr"
          >
            {data.webhookPath}
          </span>
          <RiTelegram2Line
            className="size-4 text-foreground-icon-tertiary"
            aria-hidden
          />
        </div>
      </PageSection>

      <AlertDialog
        isOpen={confirmReset}
        onOpenChange={setConfirmReset}
        title={t('telegramAdmin.resetTitle')}
        description={t('telegramAdmin.resetDesc')}
        confirmLabel={t('telegramAdmin.reset')}
        cancelLabel={t('telegramAdmin.cancel')}
        pendingLabel={t('telegramAdmin.processing')}
        onConfirm={async () => {
          setConfirmReset(false)
          await save({ regenerateSecret: true })
        }}
      />
    </div>
  )
}
