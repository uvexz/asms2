import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiKey2Line } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { KeyValue, PageSection } from '#/components/application/ui/page-section'
import { formatDateTime, quotaQuery } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { redeemUpgradeCodeFn } from '#/server/fns/upgrade-code'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'

export const Route = createFileRoute('/settings/level')({
  head: pageHead('settings:level.pageTitle'),
  component: LevelPage,
})

function LevelPage() {
  const { t, i18n } = useTranslation('settings')
  const { session } = Route.useRouteContext()
  const quota = useQuery(quotaQuery)

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">
          {t('level.heading')}
        </h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          {t('level.description')}
        </p>
      </div>

      <PageSection title={t('level.quotaSection')}>
        {quota.isError ? (
          <ErrorState
            compact
            error={quota.error}
            onRetry={() => void quota.refetch()}
            className="py-4"
          />
        ) : (
          <div className="flex flex-col gap-1">
            {quota.data?.level ? (
              <div className="mb-2 rounded-xl border border-border-button-default bg-background-secondary-default px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body-medium text-text-primary">
                    {quota.data.level.name}
                  </span>
                  <Chip color="purple">{t('level.currentLevel')}</Chip>
                </div>
                {quota.data.level.description ? (
                  <p className="mt-1 text-caption-1-regular text-text-tertiary">
                    {quota.data.level.description}
                  </p>
                ) : null}
              </div>
            ) : null}
            <KeyValue
              label={t('level.permanentMailbox')}
              value={
                quota.data
                  ? `${quota.data.mailboxUsed} / ${quota.data.mailboxLimit}`
                  : '—'
              }
            />
            <KeyValue
              label={t('level.aliasPerHour')}
              value={
                quota.data
                  ? `${quota.data.tempUsed} / ${quota.data.tempCreatePerHour}`
                  : '—'
              }
            />
            <KeyValue
              label={t('level.sentToday')}
              value={
                quota.data
                  ? t('level.sentTodayValue', {
                      sent: quota.data.sent,
                      limit: quota.data.limit,
                      remaining: quota.data.remaining,
                    })
                  : '—'
              }
            />
            <KeyValue
              label={t('level.prefixLength')}
              value={
                quota.data
                  ? t('level.prefixLengthValue', {
                      permanent: quota.data.permanentPrefixMin,
                      temp: quota.data.tempPrefixMin,
                    })
                  : '—'
              }
            />
            <KeyValue
              label={t('level.sendPermission')}
              value={
                quota.data
                  ? quota.data.allowSend
                    ? t('level.allowed')
                    : t('level.denied')
                  : '—'
              }
            />
            <KeyValue
              label={t('level.sendAttachments')}
              value={
                quota.data
                  ? quota.data.allowSendAttachments
                    ? t('level.supported')
                    : t('level.notSupported')
                  : '—'
              }
            />
            <KeyValue
              label={t('level.receiveAttachments')}
              value={
                quota.data
                  ? quota.data.allowAttachments
                    ? t('level.supported')
                    : t('level.notSupported')
                  : '—'
              }
            />
            {quota.data?.autoUpgrade ? (
              <KeyValue
                label={t('level.autoUpgrade')}
                value={t('level.autoUpgradeValue', {
                  time: formatDateTime(
                    quota.data.autoUpgrade.at,
                    i18n.language,
                  ),
                  target: quota.data.autoUpgrade.targetName,
                })}
              />
            ) : null}
            <KeyValue
              label={t('level.role')}
              value={
                session?.role === 'admin' ? t('level.admin') : t('level.user')
              }
            />
          </div>
        )}

        {quota.data && quota.data.upgradePaths.length > 0 ? (
          <div className="mt-4 flex flex-col gap-2 border-t border-separator-border pt-4">
            <span className="text-caption-1-semibold text-text-secondary">
              {t('level.upgradePaths')}
            </span>
            {quota.data.upgradePaths.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-dashed border-border-button-default px-3 py-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body-medium text-text-primary">
                    {item.name}
                  </span>
                  {item.upgradeHint ? (
                    <Chip color="cyan">{item.upgradeHint}</Chip>
                  ) : null}
                </div>
                {item.description ? (
                  <p className="mt-1 text-caption-1-regular text-text-tertiary">
                    {item.description}
                  </p>
                ) : null}
                <div className="mt-2 flex flex-col gap-1 border-t border-separator-border pt-2">
                  <span className="text-caption-1-semibold text-text-tertiary">
                    {t('level.upgradeBenefits')}
                  </span>
                  {item.benefits.length > 0 ? (
                    <ul className="flex list-disc flex-col gap-0.5 ps-4 text-caption-1-regular text-text-secondary marker:text-text-placeholder">
                      {item.benefits.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : item.caveats.length === 0 ? (
                    <p className="text-caption-1-regular text-text-tertiary">
                      {t('level.sameAsCurrent')}
                    </p>
                  ) : null}
                  {item.caveats.length > 0 ? (
                    <p className="text-caption-1-regular text-text-tertiary">
                      {t('level.caveatPrefix', {
                        caveats: item.caveats.join('; '),
                      })}
                    </p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </PageSection>

      <UpgradeCodeSection />
    </div>
  )
}

/* ------------------------------------------------------------- 升级码 ui */

function UpgradeCodeSection() {
  const { t } = useTranslation('settings')
  const queryClient = useQueryClient()
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function redeem() {
    const value = code.trim()
    if (!value || submitting) return
    setSubmitting(true)
    try {
      const result = await redeemUpgradeCodeFn({ data: { code: value } })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(t('level.upgraded', { level: result.data.levelName }))
      setCode('')
      // 等级变化会影响额度、域名白名单与附件权限，配额缓存必须重取
      await queryClient.invalidateQueries({ queryKey: queryKeys.quota })
    } catch {
      toast.error(t('level.redeemFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <PageSection
      title={t('level.upgradeCodeTitle')}
      description={t('level.upgradeCodeDescription')}
    >
      <div className="flex max-w-md flex-wrap items-end gap-3">
        <Input
          label={t('level.upgradeCode')}
          value={code}
          onChange={setCode}
          placeholder="ABCD-EFGH-IJKL-MNOP"
          autoCorrect="off"
          spellCheck="false"
          className="min-w-56"
        />
        <Button
          leadingIcon={RiKey2Line}
          onClick={() => void redeem()}
          disabled={submitting || !code.trim()}
        >
          {submitting ? t('level.redeeming') : t('level.redeem')}
        </Button>
      </div>
    </PageSection>
  )
}
