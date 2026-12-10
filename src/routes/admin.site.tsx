import { useEffect, useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RiSaveLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Switch } from '#/components/base/switch/switch'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { PageSection } from '#/components/admin/ui'
import { adminGetSettingsFn, adminUpdateSettingsFn } from '#/server/fns/admin'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { isValidTimeZone } from '#/lib/timezone'
import type { SiteSettings } from '#/server/settings'

export const Route = createFileRoute('/admin/site')({
  head: () => ({ meta: [{ title: '站点信息 · 管理后台' }] }),
  component: AdminSite,
})

const NUMBER_FIELDS: {
  key: keyof SiteSettings
  label: string
  hint?: string
}[] = [
  {
    key: 'defaultMailboxLimit',
    label: '默认长期邮箱上限',
    hint: '每个用户可创建的长期邮箱数',
  },
  {
    key: 'defaultDailySendLimit',
    label: '默认每日发件上限',
    hint: '每天 0 点（站点时区）重置；等级未配置时生效',
  },
  {
    key: 'defaultTempCreatePerHour',
    label: '默认临时邮箱每小时创建数',
    hint: '等级未配置临时邮箱每小时上限时的站点兜底值',
  },
  {
    key: 'newAccountSendCooldownHours',
    label: '新账号发信冷却（小时）',
    hint: '注册后这段时间内不能发信，管理员除外；0 表示不限制',
  },
  { key: 'permanentPrefixMin', label: '长期邮箱前缀最短长度' },
  { key: 'tempPrefixMin', label: '临时邮箱前缀最短长度' },
  { key: 'prefixMax', label: '前缀最长长度' },
  {
    key: 'tempTtlMinutes',
    label: '临时邮箱考察期（分钟）',
    hint: '考察期内收到邮件即永久保留，否则失效',
  },
  {
    key: 'tempGraceMinutes',
    label: '失效后保留（分钟）',
    hint: '仅对未激活即失效的临时邮箱生效',
  },
  { key: 'tempCooldownHours', label: '临时地址冷却（小时）' },
  { key: 'permanentCooldownDays', label: '长期地址冷却（天）' },
  { key: 'trashRetentionDays', label: '回收站保留（天）' },
  {
    key: 'orphanRetentionDays',
    label: '无法投递邮件保留（天）',
    hint: '收件地址不存在或已失效时，来信记录的保留天数，用于异常排查',
  },
  {
    key: 'deletedMailboxRetentionDays',
    label: '已删除邮箱保留（天）',
    hint: '保留期满后将彻底清除邮件及删除记录；地址冷却期未结束前仍不可被他人重新注册',
  },
]

const BOOLEAN_FIELDS: {
  key: keyof SiteSettings
  label: string
  hint?: string
}[] = [
  {
    key: 'registrationEnabled',
    label: '开放注册',
    hint: '关闭后将暂停新用户自助注册',
  },
  {
    key: 'captchaEnabled',
    label: '内置防刷校验',
    hint: '在注册、密码登录、找回密码及重发验证邮件时自动启用防刷验证，无需第三方验证码服务',
  },
  {
    key: 'allowTempSend',
    label: '允许临时邮箱发信',
    hint: '开启后允许用户使用临时邮箱对外发信（默认仅支持接收邮件）',
  },
  { key: 'allowUserDomainChoice', label: '允许用户选择域名' },
]

function AdminSite() {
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
        title="站点配置加载失败"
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
      toast.error('时区不合法，请填写 IANA 时区（如 Asia/Shanghai）')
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
          registrationEnabled: form.registrationEnabled,
          captchaEnabled: form.captchaEnabled,
          defaultMailboxLimit: form.defaultMailboxLimit,
          defaultDailySendLimit: form.defaultDailySendLimit,
          defaultTempCreatePerHour: form.defaultTempCreatePerHour,
          newAccountSendCooldownHours: form.newAccountSendCooldownHours,
          permanentPrefixMin: form.permanentPrefixMin,
          tempPrefixMin: form.tempPrefixMin,
          prefixMax: form.prefixMax,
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
        toast.error(result.error.message)
        return
      }
      toast.success('站点配置已保存')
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
      toast.error(error instanceof Error ? error.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title="站点信息"
        description="展示在登录页、页面标题与页脚"
        actions={
          <Button leadingIcon={RiSaveLine} onClick={save} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </Button>
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            label="站点名称"
            value={form.siteName}
            onChange={(value) => set('siteName', value)}
          />
          <Input
            label="站点描述"
            value={form.siteDescription}
            onChange={(value) => set('siteDescription', value)}
          />
          <Input
            label="站点地址"
            value={form.siteUrl ?? ''}
            onChange={(value) => set('siteUrl', value || null)}
            placeholder="https://mail.example.com"
            inputDir="ltr"
          />
          <Input
            label="联系邮箱"
            value={form.contactEmail ?? ''}
            onChange={(value) => set('contactEmail', value || null)}
            inputDir="ltr"
          />
          <Input
            label="Logo 地址"
            value={form.logoUrl ?? ''}
            onChange={(value) => set('logoUrl', value || null)}
            inputDir="ltr"
          />
          <Input
            label="Favicon 地址"
            value={form.faviconUrl ?? ''}
            onChange={(value) => set('faviconUrl', value || null)}
            inputDir="ltr"
          />
          <Input
            label="ICP 备案号"
            value={form.icpRecord ?? ''}
            onChange={(value) => set('icpRecord', value || null)}
          />
          <Input
            label="页脚文案"
            value={form.footerText ?? ''}
            onChange={(value) => set('footerText', value || null)}
          />
        </div>
      </PageSection>

      <PageSection
        title="配额与有效期"
        description="调整后仅对后续新创建的邮箱或新周期生效，不影响已存在的邮箱"
      >
        <div className="grid gap-4 md:grid-cols-3">
          {NUMBER_FIELDS.map((field) => (
            <Input
              key={String(field.key)}
              label={field.label}
              hint={field.hint}
              type="number"
              value={String(form[field.key] ?? 0)}
              onChange={(value) => set(field.key, Number(value || 0) as never)}
            />
          ))}
          <Input
            label="站点时区"
            value={form.timezone}
            onChange={(value) => set('timezone', value)}
            hint="标准时区标识（如 Asia/Shanghai），用于确定每日发件额度的零点重置时间"
            inputDir="ltr"
          />
        </div>
      </PageSection>

      <PageSection
        title="功能权限开关"
        description="控制站点的注册开放状态、安全校验与邮箱使用权限"
      >
        <div className="flex flex-col divide-y divide-separator-border">
          {BOOLEAN_FIELDS.map((field) => (
            <div
              key={String(field.key)}
              className="flex items-center justify-between gap-4 py-3"
            >
              <div>
                <p className="text-body-medium text-text-primary">
                  {field.label}
                </p>
                {field.hint ? (
                  <p className="text-caption-1-regular text-text-tertiary">
                    {field.hint}
                  </p>
                ) : null}
              </div>
              <Switch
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
