import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RiAddLine,
  RiDeleteBinLine,
  RiFileCopyLine,
  RiRefreshLine,
  RiSaveLine,
  RiSendPlaneLine,
  RiTelegram2Line,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { AlertDialog } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Spinner } from '#/components/base/spinner/spinner'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { PageSection } from '#/components/application/ui/page-section'
import { LocaleSwitcher } from '#/components/application/i18n/locale-switcher'
import { authClient } from '#/lib/auth-client'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import {
  createTelegramBindCodeFn,
  telegramStatusFn,
  unbindTelegramFn,
  updateTelegramNotifyFn,
} from '#/server/fns/telegram'
import {
  createPushChannelFn,
  deletePushChannelFn,
  pushStatusFn,
  testPushChannelFn,
  updatePushChannelFn,
} from '#/server/fns/push'
import { PUSH_CHANNEL_IDS } from '#/lib/push-channels'
import type { PushChannelId, PushScope } from '#/lib/push-channels'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'

const PUSHOO_DOCS_URL = 'https://twikoo.js.org/pushoo.html'

export const Route = createFileRoute('/settings/profile')({
  head: pageHead('settings:profile.pageTitle'),
  component: ProfilePage,
})

function ProfilePage() {
  const { session } = Route.useRouteContext()
  const { t } = useTranslation(['settings', 'common'])

  const [name, setName] = useState(session?.name ?? '')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setName(session?.name ?? '')
  }, [session?.name])

  async function saveProfile() {
    if (saving) return
    setSaving(true)
    try {
      const { error } = await authClient.updateUser({ name })
      if (error) {
        toast.error(error.message ?? t('profile.saveFailed'))
        return
      }
      toast.success(t('profile.updated'))
    } catch {
      toast.error(t('profile.networkFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">
          {t('profile.heading')}
        </h2>
        <p className="mt-1 break-all text-body-regular text-text-secondary">
          {session?.email}
        </p>
      </div>

      <PageSection title={t('profile.section')}>
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label={t('profile.nickname')}
            value={name}
            onChange={setName}
            className="max-w-xs"
          />
          <Button
            leadingIcon={RiSaveLine}
            onClick={saveProfile}
            disabled={saving}
          >
            {saving ? t('profile.saving') : t('profile.save')}
          </Button>
        </div>
      </PageSection>

      <PageSection
        title={t('common:language.label')}
        description={t('common:language.description')}
      >
        <LocaleSwitcher size="md" />
      </PageSection>

      <TelegramSection />

      <PushSection />
    </div>
  )
}

/* ------------------------------------------------------------ telegram ui */

type TelegramScope = 'all' | 'temp' | 'permanent'

interface TelegramLinkView {
  id: string
  chatLabel: string
  notifyEnabled: boolean
  notifyScope: TelegramScope
  linkedAt: number
  lastNotifiedAt: number | null
}

function TelegramSection() {
  const { t, i18n } = useTranslation(['settings', 'common'])
  const status = useQuery({
    queryKey: queryKeys.telegramStatus,
    queryFn: async () => unwrap(await telegramStatusFn()),
    staleTime: 10_000,
  })
  const [code, setCode] = useState<{
    code: string
    expiresAt: number
    deepLink: string | null
  } | null>(null)
  const [generating, setGenerating] = useState(false)
  const [unbinding, setUnbinding] = useState<TelegramLinkView | null>(null)

  const data = status.data

  async function generateCode() {
    if (generating) return
    setGenerating(true)
    try {
      const result = await createTelegramBindCodeFn()
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      setCode(result.data)
    } catch (error) {
      toast.error(localizeError(t, error))
    } finally {
      setGenerating(false)
    }
  }

  async function toggleNotify(link: TelegramLinkView, enabled: boolean) {
    const result = await updateTelegramNotifyFn({
      data: { linkId: link.id, notifyEnabled: enabled },
    })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    await status.refetch()
  }

  async function changeScope(link: TelegramLinkView, scope: TelegramScope) {
    const result = await updateTelegramNotifyFn({
      data: { linkId: link.id, notifyScope: scope },
    })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    await status.refetch()
  }

  async function unbind(link: TelegramLinkView) {
    const result = await unbindTelegramFn({ data: { linkId: link.id } })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('telegram.unbound'))
    setUnbinding(null)
    await status.refetch()
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('common:actions.copied'))
    } catch {
      toast.error(t('telegram.copyFailed'))
    }
  }

  return (
    <PageSection
      title={t('telegram.title')}
      description={t('telegram.description')}
      actions={
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiRefreshLine}
          onClick={() => void status.refetch()}
        >
          {t('telegram.refresh')}
        </Button>
      }
    >
      {status.isLoading ? (
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> {t('telegram.loading')}
        </div>
      ) : null}

      {status.isError ? (
        <ErrorState
          compact
          title={t('telegram.loadFailed')}
          error={status.error}
          onRetry={() => void status.refetch()}
          className="py-4"
        />
      ) : null}

      {data && !data.enabled ? (
        <p className="rounded-xl border border-border-button-default bg-background-secondary-default px-3 py-2 text-caption-1-regular text-text-secondary">
          {t('telegram.disabled')}
        </p>
      ) : null}

      {data?.enabled ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-caption-1-regular text-text-tertiary">
              {data.botUsername ? (
                <>
                  {t('telegram.bot')}
                  <span className="font-mono text-text-secondary" dir="ltr">
                    @{data.botUsername}
                  </span>
                </>
              ) : (
                t('telegram.botEnabled')
              )}
              {' · '}
              {t('telegram.maxLinks', { count: data.maxLinks })}
            </p>
            <Button
              size="small"
              leadingIcon={RiTelegram2Line}
              onClick={() => void generateCode()}
              disabled={generating || data.links.length >= data.maxLinks}
            >
              {generating ? t('telegram.generating') : t('telegram.generate')}
            </Button>
          </div>

          {code ? (
            <div className="rounded-xl border border-accent-200 bg-accent-50 p-3">
              <p className="text-caption-1-regular text-accent-800">
                {t('telegram.bindInstructions')}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <code className="font-mono text-title-3-semibold tracking-wider text-accent-900">
                  /bind {code.code}
                </code>
                <Button
                  size="small"
                  variant="secondary"
                  leadingIcon={RiFileCopyLine}
                  onClick={() => void copy(`/bind ${code.code}`)}
                >
                  {t('telegram.copyCommand')}
                </Button>
                {code.deepLink ? (
                  <a
                    href={code.deepLink}
                    target="_blank"
                    rel="noreferrer"
                    className="text-caption-1-medium text-accent-700 underline underline-offset-2"
                  >
                    {t('telegram.openInTelegram')}
                  </a>
                ) : null}
                <span className="text-caption-1-regular text-accent-700">
                  {t('telegram.refreshHint')}
                </span>
              </div>
            </div>
          ) : null}

          {data.links.length === 0 ? (
            <p className="text-caption-1-regular text-text-tertiary">
              {t('telegram.noLinks')}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {data.links.map((link) => (
                <div
                  key={link.id}
                  className="flex flex-col gap-3 rounded-xl border border-border-button-default px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-body-medium text-text-primary">
                        {link.chatLabel}
                      </span>
                      <Chip color={link.notifyEnabled ? 'lime' : 'gray'}>
                        {link.notifyEnabled
                          ? t('telegram.pushEnabled')
                          : t('telegram.paused')}
                      </Chip>
                    </div>
                    <span className="truncate text-caption-1-regular text-text-tertiary">
                      {link.lastNotifiedAt
                        ? t('telegram.lastPush', {
                            time: formatDateTime(
                              link.lastNotifiedAt,
                              i18n.language,
                            ),
                          })
                        : t('telegram.neverPushed')}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Select
                      aria-label={t('telegram.scope')}
                      size="sm"
                      selectedKey={link.notifyScope}
                      onSelectionChange={(key) =>
                        void changeScope(link, key as TelegramScope)
                      }
                      className="w-36"
                    >
                      <SelectItem id="all">{t('telegram.all')}</SelectItem>
                      <SelectItem id="temp">
                        {t('telegram.tempOnly')}
                      </SelectItem>
                      <SelectItem id="permanent">
                        {t('telegram.permanentOnly')}
                      </SelectItem>
                    </Select>
                    <Switch
                      size="sm"
                      isSelected={link.notifyEnabled}
                      onChange={(enabled) => void toggleNotify(link, enabled)}
                    >
                      {t('telegram.notify')}
                    </Switch>
                    <Button
                      size="small"
                      variant="ghost"
                      aria-label={t('telegram.unbindAria', {
                        chat: link.chatLabel,
                      })}
                      onClick={() => setUnbinding(link)}
                    >
                      <RiDeleteBinLine className="size-4" aria-hidden />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      <AlertDialog
        isOpen={Boolean(unbinding)}
        onOpenChange={(open) => {
          if (!open) setUnbinding(null)
        }}
        title={t('telegram.unbindTitle')}
        description={
          unbinding
            ? t('telegram.unbindConfirm', { chat: unbinding.chatLabel })
            : ''
        }
        confirmLabel={t('telegram.unbind')}
        cancelLabel={t('common:actions.cancel')}
        pendingLabel={t('telegram.unbinding')}
        onConfirm={async () => {
          if (unbinding) await unbind(unbinding)
        }}
      />
    </PageSection>
  )
}

/* ------------------------------------------------------------ pushoo ui */

interface PushChannelView {
  id: string
  channel: string
  label: string | null
  tokenLast4: string
  notifyEnabled: boolean
  notifyScope: PushScope
  lastNotifiedAt: number | null
  lastError: string | null
  lastErrorAt: number | null
  createdAt: number
}

function PushSection() {
  const { t, i18n } = useTranslation(['settings', 'common'])
  const status = useQuery({
    queryKey: queryKeys.pushStatus,
    queryFn: async () => unwrap(await pushStatusFn()),
    staleTime: 10_000,
  })
  const [channel, setChannel] = useState<PushChannelId>('bark')
  const [token, setToken] = useState('')
  const [label, setLabel] = useState('')
  const [adding, setAdding] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<PushChannelView | null>(null)

  const data = status.data

  function channelLabel(id: string): string {
    return t(`push.channels.${id}` as 'push.channels.bark')
  }

  function channelHint(id: PushChannelId): string {
    return t(
      `push.guide.channels.${id}.hint` as 'push.guide.channels.bark.hint',
    )
  }

  function channelFormat(id: PushChannelId): string {
    return t(
      `push.guide.channels.${id}.format` as 'push.guide.channels.bark.format',
    )
  }

  function channelList(id: PushChannelId, field: 'steps' | 'notes'): string[] {
    return t(`push.guide.channels.${id}.${field}`, {
      returnObjects: true,
    })
  }

  async function addChannel() {
    if (adding || !token.trim()) return
    setAdding(true)
    try {
      const result = await createPushChannelFn({
        data: {
          channel,
          token,
          label: label.trim() || undefined,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(t('push.added'))
      setToken('')
      setLabel('')
      await status.refetch()
    } catch (error) {
      toast.error(localizeError(t, error))
    } finally {
      setAdding(false)
    }
  }

  async function toggleNotify(row: PushChannelView, enabled: boolean) {
    const result = await updatePushChannelFn({
      data: { id: row.id, notifyEnabled: enabled },
    })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    await status.refetch()
  }

  async function changeScope(row: PushChannelView, scope: PushScope) {
    const result = await updatePushChannelFn({
      data: { id: row.id, notifyScope: scope },
    })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      return
    }
    await status.refetch()
  }

  async function testChannel(row: PushChannelView) {
    if (testingId) return
    setTestingId(row.id)
    try {
      const result = await testPushChannelFn({ data: { id: row.id } })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        await status.refetch()
        return
      }
      toast.success(t('push.testSent'))
      await status.refetch()
    } catch (error) {
      toast.error(localizeError(t, error))
    } finally {
      setTestingId(null)
    }
  }

  async function removeChannel(row: PushChannelView) {
    const result = await deletePushChannelFn({ data: { id: row.id } })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('push.deleted'))
    setDeleting(null)
    await status.refetch()
  }

  return (
    <PageSection
      title={t('push.title')}
      description={t('push.description')}
      actions={
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiRefreshLine}
          onClick={() => void status.refetch()}
        >
          {t('push.refresh')}
        </Button>
      }
    >
      {status.isLoading ? (
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> {t('push.loading')}
        </div>
      ) : null}

      {status.isError ? (
        <ErrorState
          compact
          title={t('push.loadFailed')}
          error={status.error}
          onRetry={() => void status.refetch()}
          className="py-4"
        />
      ) : null}

      {data ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 rounded-xl border border-border-button-default bg-background-secondary-default p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label={t('push.channel')}
                selectedKey={channel}
                onSelectionChange={(key) => setChannel(key as PushChannelId)}
                className="w-full"
              >
                {PUSH_CHANNEL_IDS.map((id) => (
                  <SelectItem key={id} id={id}>
                    {channelLabel(id)}
                  </SelectItem>
                ))}
              </Select>
              <Input
                label={t('push.label')}
                value={label}
                onChange={setLabel}
                placeholder={t('push.labelPlaceholder')}
              />
            </div>
            <Input
              label={t('push.token')}
              type="password"
              value={token}
              onChange={setToken}
              inputDir="ltr"
              autoComplete="off"
              hint={channelHint(channel)}
            />
            <div className="flex flex-col gap-2.5 rounded-xl border border-separator-border bg-background-primary-default p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-caption-1-semibold text-text-primary">
                  {t('push.guide.title', { channel: channelLabel(channel) })}
                </span>
                <a
                  href={PUSHOO_DOCS_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="text-caption-1-medium text-accent-700 underline underline-offset-2"
                >
                  {t('push.guide.docs')}
                </a>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-caption-1-regular text-text-tertiary">
                  {t('push.guide.formatLabel')}
                </span>
                <code
                  className="w-fit max-w-full break-all rounded-md bg-background-tertiary-default px-1.5 py-0.5 font-mono text-caption-1-medium text-text-secondary"
                  dir="ltr"
                >
                  {channelFormat(channel)}
                </code>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-caption-1-regular text-text-tertiary">
                  {t('push.guide.stepsLabel')}
                </span>
                <ol className="flex list-decimal flex-col gap-1 ps-5 text-caption-1-regular text-text-secondary marker:text-text-tertiary">
                  {channelList(channel, 'steps').map((step, index) => (
                    <li key={index}>{step}</li>
                  ))}
                </ol>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-caption-1-regular text-text-tertiary">
                  {t('push.guide.notesLabel')}
                </span>
                <ul className="flex list-disc flex-col gap-1 ps-5 text-caption-1-regular text-text-secondary marker:text-text-tertiary">
                  {channelList(channel, 'notes').map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="flex justify-end">
              <Button
                size="small"
                leadingIcon={RiAddLine}
                onClick={() => void addChannel()}
                disabled={
                  adding ||
                  !token.trim() ||
                  data.channels.length >= data.maxChannels
                }
              >
                {adding ? t('push.adding') : t('push.add')}
              </Button>
            </div>
          </div>

          <p className="text-caption-1-regular text-text-tertiary">
            {t('push.count', {
              count: data.channels.length,
              max: data.maxChannels,
            })}
          </p>

          {data.channels.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border-button-default p-4 text-center text-caption-1-regular text-text-tertiary">
              {t('push.empty')}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {data.channels.map((row) => {
                const name = row.label || channelLabel(row.channel)
                return (
                  <div
                    key={row.id}
                    className="flex flex-col gap-3 rounded-xl border border-border-button-default px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-body-medium text-text-primary">
                          {name}
                        </span>
                        <Chip color={row.notifyEnabled ? 'lime' : 'gray'}>
                          {row.notifyEnabled
                            ? t('push.pushEnabled')
                            : t('push.paused')}
                        </Chip>
                      </div>
                      <span className="truncate text-caption-1-regular text-text-tertiary">
                        {row.label ? `${channelLabel(row.channel)} · ` : ''}
                        {t('push.tokenTail', { last4: row.tokenLast4 })}
                        {' · '}
                        {row.lastNotifiedAt
                          ? t('push.lastPush', {
                              time: formatDateTime(
                                row.lastNotifiedAt,
                                i18n.language,
                              ),
                            })
                          : t('push.neverPushed')}
                      </span>
                      {row.lastError ? (
                        <span className="break-all text-caption-1-regular text-text-error-primary">
                          {row.lastError}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <Select
                        aria-label={t('push.scope')}
                        size="sm"
                        selectedKey={row.notifyScope}
                        onSelectionChange={(key) =>
                          void changeScope(row, key as PushScope)
                        }
                        className="w-36"
                      >
                        <SelectItem id="all">{t('push.all')}</SelectItem>
                        <SelectItem id="temp">{t('push.tempOnly')}</SelectItem>
                        <SelectItem id="permanent">
                          {t('push.permanentOnly')}
                        </SelectItem>
                      </Select>
                      <Switch
                        size="sm"
                        isSelected={row.notifyEnabled}
                        onChange={(enabled) => void toggleNotify(row, enabled)}
                      >
                        {t('push.notify')}
                      </Switch>
                      <Button
                        size="small"
                        variant="secondary"
                        leadingIcon={RiSendPlaneLine}
                        onClick={() => void testChannel(row)}
                        disabled={testingId !== null}
                      >
                        {testingId === row.id
                          ? t('push.testing')
                          : t('push.test')}
                      </Button>
                      <Button
                        size="small"
                        variant="ghost"
                        aria-label={t('push.deleteAria', { name })}
                        onClick={() => setDeleting(row)}
                      >
                        <RiDeleteBinLine className="size-4" aria-hidden />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : null}

      <AlertDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('push.deleteTitle')}
        description={
          deleting
            ? t('push.deleteConfirm', {
                name: deleting.label || channelLabel(deleting.channel),
              })
            : ''
        }
        confirmLabel={t('push.delete')}
        cancelLabel={t('common:actions.cancel')}
        pendingLabel={t('push.deleting')}
        onConfirm={async () => {
          if (deleting) await removeChannel(deleting)
        }}
      />
    </PageSection>
  )
}
