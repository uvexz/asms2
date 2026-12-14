import { useState } from 'react'
import { getRouteApi } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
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
      <PageSection title="密码" description="正在读取站点登录方式">
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> 加载中…
        </div>
      </PageSection>
    )
  }

  if (!emailEnabled) {
    return (
      <PageSection title="密码" description="当前站点未开启邮箱密码登录">
        <p className="text-caption-1-regular text-text-tertiary">
          你的账号通过第三方登录或 Passkey 进入，没有可修改的密码。
        </p>
      </PageSection>
    )
  }

  async function submit() {
    if (saving) return
    if (next.length < 8) {
      toast.error('新密码至少 8 位')
      return
    }
    if (next !== confirm) {
      toast.error('两次输入的新密码不一致')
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
        toast.error(error.message ?? '修改密码失败，请确认当前密码是否正确')
        return
      }
      toast.success(revokeOthers ? '密码已更新，其他设备已下线' : '密码已更新')
      setCurrent('')
      setNext('')
      setConfirm('')
    } catch {
      toast.error('修改密码失败，请检查网络后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <PageSection
      title="密码"
      description={`修改 ${session?.email ?? '账号'} 的登录密码；改完后当前会话保持登录`}
    >
      <div className="flex max-w-xs flex-col gap-3">
        <Input
          label="当前密码"
          type="password"
          value={current}
          onChange={setCurrent}
          autoComplete="current-password"
        />
        <Input
          label="新密码"
          type="password"
          hint="至少 8 位"
          value={next}
          onChange={setNext}
          autoComplete="new-password"
        />
        <Input
          label="确认新密码"
          type="password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
        />
        <Switch isSelected={revokeOthers} onChange={setRevokeOthers}>
          同时退出其他设备上的登录
        </Switch>
        <p className="text-caption-1-regular text-text-tertiary">
          怀疑账号泄露时建议开启；关闭则只改密码，其他设备保持登录。
        </p>
        <Button
          leadingIcon={RiSaveLine}
          onClick={() => void submit()}
          disabled={saving || !current || !next || !confirm}
          className="w-fit"
        >
          {saving ? '提交中…' : '修改密码'}
        </Button>
      </div>
    </PageSection>
  )
}
