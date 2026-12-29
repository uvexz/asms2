import { useEffect, useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiSaveLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Textarea } from '#/components/base/textarea/textarea'
import { Switch } from '#/components/base/switch/switch'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { MarkdownContent } from '#/components/application/ui/markdown-content'
import { PageSection } from '#/components/admin/ui'
import { adminGetSettingsFn, adminUpdateSettingsFn } from '#/server/fns/admin'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { isValidTimeZone } from '#/lib/timezone'
import { MAX_ANNOUNCEMENT_CHARS } from '#/lib/announcement'
import type { SiteSettings } from '#/server/settings'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'
import type { TranslationKey } from '#/i18n/types'

export const Route = createFileRoute('/admin/site')({
  head: pageHead('admin:site.pageTitle'),
  component: AdminSite,
})

const NUMBER_FIELDS: {
  key: keyof SiteSettings
  labelKey: TranslationKey<'admin'>
  hintKey?: TranslationKey<'admin'>
}[] = [
  {
    key: 'tempTtlMinutes',
    labelKey: 'site.ttlLabel',
    hintKey: 'site.ttlHint',
  },
  {
    key: 'tempGraceMinutes',
    labelKey: 'site.graceLabel',
    hintKey: 'site.graceHint',
  },
  { key: 'tempCooldownHours', labelKey: 'site.tempCooldown' },
  { key: 'permanentCooldownDays', labelKey: 'site.permCooldown' },
  { key: 'trashRetentionDays', labelKey: 'site.trashRetention' },
  {
    key: 'orphanRetentionDays',
    labelKey: 'site.orphanLabel',
    hintKey: 'site.orphanHint',
  },
  {
    key: 'deletedMailboxRetentionDays',
    labelKey: 'site.deletedMailboxLabel',
    hintKey: 'site.deletedMailboxHint',
  },
]

const BOOLEAN_FIELDS: {
  key: keyof SiteSettings
  labelKey: TranslationKey<'admin'>
  hintKey?: TranslationKey<'admin'>
}[] = [
  {
    key: 'registrationEnabled',
    labelKey: 'site.registrationLabel',
    hintKey: 'site.registrationHint',
  },
  {
    key: 'captchaEnabled',
    labelKey: 'site.captchaLabel',
    hintKey: 'site.captchaHint',
  },
  {
    key: 'allowTempSend',
    labelKey: 'site.tempSendLabel',
    hintKey: 'site.tempSendHint',
  },
  { key: 'allowUserDomainChoice', labelKey: 'site.domainChoice' },
]

function AdminSite() {
  const { t } = useTranslation('admin')
  const router = useRouter()
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.admin.site,
    queryFn: async () => unwrap(await adminGetSettingsFn()),
  })
  const [form, setForm] = useState<SiteSettings | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (query.data) setForm(query.data)
  }, [query.data])

  if (query.isError) {
    return (
      <ErrorState
        error={query.error}
        title={t('site.loadFailed')}
        onRetry={() => void query.refetch()}
      />
    )
  }

  if (!form) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="size-6" />
      </div>
    )
  }

  function set<TKey extends keyof SiteSettings>(
    key: TKey,
    value: SiteSettings[TKey],
  ) {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev))
  }

  async function save() {
    if (!form) return
    if (!isValidTimeZone(form.timezone)) {
      toast.error(t('site.invalidTimezone'))
      return
    }
    setSaving(true)
    try {
      const result = await adminUpdateSettingsFn({
        data: {
          siteName: form.siteName,
          siteDescription: form.siteDescription,
          // 之前漏传，导致「站点地址」改了保存不生效
          siteUrl: form.siteUrl,
          logoUrl: form.logoUrl,
          faviconUrl: form.faviconUrl,
          contactEmail: form.contactEmail,
          icpRecord: form.icpRecord,
          footerText: form.footerText,
          announcementMarkdown: form.announcementMarkdown,
          registrationEnabled: form.registrationEnabled,
          captchaEnabled: form.captchaEnabled,
          tempTtlMinutes: form.tempTtlMinutes,
          tempGraceMinutes: form.tempGraceMinutes,
          tempCooldownHours: form.tempCooldownHours,
          permanentCooldownDays: form.permanentCooldownDays,
          allowTempSend: form.allowTempSend,
          allowUserDomainChoice: form.allowUserDomainChoice,
          trashRetentionDays: form.trashRetentionDays,
          orphanRetentionDays: form.orphanRetentionDays,
          deletedMailboxRetentionDays: form.deletedMailboxRetentionDays,
          timezone: form.timezone,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(t('site.saved'))
      // 根 loader 的站点信息走 publicSite 缓存，保存后先失效再 invalidate 路由
      queryClient.setQueryData(queryKeys.admin.site, result.data)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.publicSite }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.publicLoginConfig,
        }),
      ])
      await router.invalidate()
    } catch (error) {
      // 校验失败由 server fn 的 validator 抛出，不会走 result 分支
      toast.error(error instanceof Error ? error.message : t('site.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title={t('site.title')}
        description={t('site.description')}
        actions={
          <Button leadingIcon={RiSaveLine} onClick={save} disabled={saving}>
            {saving ? t('site.saving') : t('site.save')}
          </Button>
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            label={t('site.name')}
            value={form.siteName}
            onChange={(value) => set('siteName', value)}
          />
          <Input
            label={t('site.siteDescription')}
            value={form.siteDescription}
            onChange={(value) => set('siteDescription', value)}
          />
          <Input
            label={t('site.url')}
            value={form.siteUrl ?? ''}
            onChange={(value) => set('siteUrl', value || null)}
            placeholder="https://mail.example.com"
            inputDir="ltr"
          />
          <Input
            label={t('site.contact')}
            value={form.contactEmail ?? ''}
            onChange={(value) => set('contactEmail', value || null)}
            inputDir="ltr"
          />
          <Input
            label={t('site.logo')}
            value={form.logoUrl ?? ''}
            onChange={(value) => set('logoUrl', value || null)}
            inputDir="ltr"
          />
          <Input
            label={t('site.favicon')}
            value={form.faviconUrl ?? ''}
            onChange={(value) => set('faviconUrl', value || null)}
            inputDir="ltr"
          />
          <Input
            label={t('site.icp')}
            value={form.icpRecord ?? ''}
            onChange={(value) => set('icpRecord', value || null)}
          />
          <Input
            label={t('site.footer')}
            value={form.footerText ?? ''}
            onChange={(value) => set('footerText', value || null)}
          />
        </div>
      </PageSection>

      <PageSection
        title={t('site.announcementTitle')}
        description={t('site.announcementDesc')}
      >
        <div className="flex flex-col gap-4">
          <Textarea
            label={t('site.announcementLabel')}
            hint={t('site.announcementHint')}
            value={form.announcementMarkdown}
            onChange={(value) => set('announcementMarkdown', value)}
            placeholder={t('site.announcementPlaceholder')}
            rows={8}
            maxLength={MAX_ANNOUNCEMENT_CHARS}
            showCount
          />
          {form.announcementMarkdown.trim() ? (
            <div className="rounded-3xl border border-border-button-default bg-background-secondary-default p-4">
              <p className="mb-3 text-caption-1-semibold text-text-tertiary">
                {t('site.announcementPreview')}
              </p>
              <MarkdownContent source={form.announcementMarkdown} />
            </div>
          ) : null}
        </div>
      </PageSection>

      <PageSection
        title={t('site.validityTitle')}
        description={t('site.validityDesc')}
      >
        <div className="grid gap-4 md:grid-cols-3">
          {NUMBER_FIELDS.map((field) => (
            <Input
              key={String(field.key)}
              label={t(field.labelKey)}
              hint={field.hintKey ? t(field.hintKey) : undefined}
              type="number"
              value={String(form[field.key] ?? 0)}
              onChange={(value) => set(field.key, Number(value || 0) as never)}
            />
          ))}
          <Input
            label={t('site.timezone')}
            value={form.timezone}
            onChange={(value) => set('timezone', value)}
            hint={t('site.timezoneHint')}
            inputDir="ltr"
          />
        </div>
      </PageSection>

      <PageSection
        title={t('site.togglesTitle')}
        description={t('site.togglesDesc')}
      >
        <div className="flex flex-col divide-y divide-separator-border">
          {BOOLEAN_FIELDS.map((field) => (
            <div
              key={String(field.key)}
              className="flex items-center justify-between gap-4 py-3"
            >
              <div>
                <p className="text-body-medium text-text-primary">
                  {t(field.labelKey)}
                </p>
                {field.hintKey ? (
                  <p className="text-caption-1-regular text-text-tertiary">
                    {t(field.hintKey)}
                  </p>
                ) : null}
              </div>
              <Switch
                aria-label={t(field.labelKey)}
                isSelected={Boolean(form[field.key])}
                onChange={(selected) => set(field.key, selected as never)}
              />
            </div>
          ))}
        </div>
      </PageSection>
    </div>
  )
}
