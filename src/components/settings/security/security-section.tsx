import { useEffect, useState } from 'react'
import { getRouteApi } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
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
        setPasskeyError(new Error(result.error.message ?? '读取 Passkey 失败'))
        return
      }
      setPasskeys(result.data)
    } catch (error) {
      setPasskeyError(error)
      toast.error('读取 Passkey 失败，请检查网络后重试')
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
        const message = result.error.message ?? '绑定 Passkey 失败'
        toast.error(
          /SESSION_NOT_FRESH|fresh/i.test(message)
            ? '当前登录已超过 24 小时，请退出后重新登录再添加 Passkey'
            : message,
        )
        return
      }
      toast.success('Passkey 已绑定')
      setName('')
      await loadPasskeys()
    } catch {
      toast.error('绑定 Passkey 失败，请检查网络或浏览器权限后重试')
    } finally {
      setAdding(false)
    }
  }

  async function removePasskey(row: PasskeyRow) {
    let result: Awaited<ReturnType<typeof authClient.passkey.deletePasskey>>
    try {
      result = await authClient.passkey.deletePasskey({ id: row.id })
    } catch {
      toast.error('删除 Passkey 失败，请检查网络后重试')
      throw new Error('Passkey deletion request failed')
    }
    if (result.error) {
      toast.error(result.error.message ?? '删除失败')
      throw new Error(result.error.message ?? '删除失败')
    }
    setPasskeys((prev) => prev.filter((item) => item.id !== row.id))
    setDeleting(null)
    toast.success('Passkey 已删除')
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
        toast.error(error.message ?? '发送失败，请稍后再试')
        return
      }
      toast.success('验证邮件已发送')
    } catch {
      toast.error('发送失败，请检查网络后重试')
    } finally {
      setSending(false)
    }
  }

  if (authQuery.isLoading) {
    return (
      <PageSection title="登录与安全" description="正在读取站点登录方式">
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> 加载中…
        </div>
      </PageSection>
    )
  }

  return (
    <PageSection
      title="登录与安全"
      description="管理账号的邮箱验证状态，以及用于快捷登录的通行密钥（Passkey）"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-body-regular text-text-primary">邮箱验证</span>
          <Chip color={session?.emailVerified ? 'lime' : 'yellow'}>
            {session?.emailVerified ? '已验证' : '未验证'}
          </Chip>
        </div>
        {canVerifyEmail && !session?.emailVerified ? (
          <Button
            size="small"
            variant="secondary"
            onClick={() => void resendVerification()}
            disabled={sending}
          >
            {sending ? '发送中…' : '发送验证邮件'}
          </Button>
        ) : null}
      </div>
      {!verificationRequired && !canVerifyEmail ? (
        <p className="mt-1 text-caption-1-regular text-text-tertiary">
          当前站点未强制要求验证邮箱，账号可正常使用全部功能。
        </p>
      ) : !verificationRequired && canVerifyEmail && !session?.emailVerified ? (
        <p className="mt-1 text-caption-1-regular text-text-tertiary">
          请先完成邮箱验证，验证完成后该账号才能成为站点管理员。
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
          本站暂未开启 Passkey 无密码登录功能。
        </p>
      ) : !supported ? (
        <p className="mt-2 text-caption-1-regular text-text-tertiary">
          当前浏览器或访问环境不支持 Passkey（请使用支持的现代浏览器并通过安全的
          HTTPS 连接访问）。
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Input
              label="名称"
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
              {adding ? '等待验证…' : '添加 Passkey'}
            </Button>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            {loading ? (
              <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
                <Spinner className="size-4" /> 加载中…
              </div>
            ) : null}
            {!loading && passkeyError ? (
              <ErrorState
                compact
                error={passkeyError}
                title="读取 Passkey 失败"
                onRetry={() => void loadPasskeys()}
              />
            ) : null}
            {!loading && !passkeyError && passkeys.length === 0 ? (
              <p className="text-caption-1-regular text-text-tertiary">
                暂未添加通行密钥。绑定后可使用指纹、面容或设备锁屏快捷登录。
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
                      绑定于{' '}
                      {new Date(item.createdAt).toLocaleDateString('zh-CN')}
                    </p>
                  ) : null}
                </div>
                <Button
                  size="small"
                  variant="ghost"
                  aria-label={`删除 Passkey ${item.name || ''}`.trim()}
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
        title="删除 Passkey"
        description={
          deleting
            ? `确定删除「${deleting.name || 'Passkey'}」吗？之后将无法用它登录。`
            : ''
        }
        confirmLabel="删除"
        cancelLabel="取消"
        pendingLabel="删除中…"
        onConfirm={async () => {
          if (deleting) await removePasskey(deleting)
        }}
      />
    </PageSection>
  )
}
