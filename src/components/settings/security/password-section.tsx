import { useState } from 'react'
import { getRouteApi } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiSaveLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'
import { PageSection } from '#/components/application/ui/page-section'
import { Spinner } from '#/components/base/spinner/spinner'
import { authClient } from '#/lib/auth-client'
import { loginConfigQuery } from '#/lib/api'

const routeApi = getRouteApi('/settings/security')

/* ------------------------------------------------------------- password ui */

export function PasswordSection() {
  const { t } = useTranslation('settings')
  const authQuery = useQuery(loginConfigQuery)
  // 站点关闭邮箱密码登录时没有可改的密码；纯 OAuth / Passkey 账号同样如此
  const emailEnabled = authQuery.data?.emailPassword.enabled ?? false
  const { session } = routeApi.useRouteContext()

  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [revokeOthers, setRevokeOthers] = useState(true)
  const [saving, setSaving] = useState(false)

  if (authQuery.isLoading) {
    return (
      <PageSection
        title={t('security.passwordTitle')}
        description={t('security.loadingMethods')}
      >
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> {t('security.loading')}
        </div>
      </PageSection>
    )
  }

  if (!emailEnabled) {
    return (
      <PageSection
        title={t('security.passwordTitle')}
        description={t('security.passwordDisabled')}
      >
        <p className="text-caption-1-regular text-text-tertiary">
          {t('security.passwordThirdParty')}
        </p>
      </PageSection>
    )
  }

  async function submit() {
    if (saving) return
    if (next.length < 8) {
      toast.error(t('security.newTooShort'))
      return
    }
    if (next !== confirm) {
      toast.error(t('security.mismatch'))
      return
    }
    setSaving(true)
    try {
      const { error } = await authClient.changePassword({
        currentPassword: current,
        newPassword: next,
        // 默认把其他设备一起下线：改密码的常见动机就是怀疑账号泄露
        revokeOtherSessions: revokeOthers,
      })
      if (error) {
        toast.error(t('security.changeFailed'))
        return
      }
      toast.success(
        revokeOthers ? t('security.changedRevoked') : t('security.changed'),
      )
      setCurrent('')
      setNext('')
      setConfirm('')
    } catch {
      toast.error(t('security.changeFailedNetwork'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <PageSection
      title={t('security.passwordTitle')}
      description={t('security.passwordDesc', {
        account: session?.email ?? '',
      })}
    >
      <div className="flex max-w-xs flex-col gap-3">
        <Input
          label={t('security.currentPassword')}
          type="password"
          value={current}
          onChange={setCurrent}
          autoComplete="current-password"
        />
        <Input
          label={t('security.newPassword')}
          type="password"
          hint={t('security.newPasswordHint')}
          value={next}
          onChange={setNext}
          autoComplete="new-password"
        />
        <Input
          label={t('security.confirmNewPassword')}
          type="password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
        />
        <Switch isSelected={revokeOthers} onChange={setRevokeOthers}>
          {t('security.revokeOthers')}
        </Switch>
        <p className="text-caption-1-regular text-text-tertiary">
          {t('security.revokeOthersHint')}
        </p>
        <Button
          leadingIcon={RiSaveLine}
          onClick={() => void submit()}
          disabled={saving || !current || !next || !confirm}
          className="w-fit"
        >
          {saving ? t('security.saving') : t('security.changePassword')}
        </Button>
      </div>
    </PageSection>
  )
}
