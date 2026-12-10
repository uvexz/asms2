import { useEffect, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiFingerprintLine,
  RiGithubLine,
  RiGoogleLine,
  RiLinkM,
  RiMailLine,
  RiRefreshLine,
  RiSaveLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Divider } from '#/components/base/divider/divider'
import { Input } from '#/components/base/input/input'
import {
  AlertDialog,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { PageSection } from '#/components/admin/ui'
import { authClient } from '#/lib/auth-client'
import {
  clearUserCaches,
  formatDateTime,
  loginConfigQuery,
  unwrap,
} from '#/lib/api'
import { usePowHeaders } from '#/lib/pow-client'
import { queryKeys } from '#/lib/query-keys'
import {
  deleteAccountFn,
  listSsoAccountsFn,
  unlinkSsoAccountFn,
} from '#/server/fns/account'

export const Route = createFileRoute('/settings/security')({
  // OAuth 绑定回调会带 linked / error，用完即清
  validateSearch: (search: Record<string, unknown>) => {
    const result: { linked?: string; error?: string } = {}
    if (typeof search.linked === 'string') result.linked = search.linked
    if (typeof search.error === 'string') result.error = search.error
    return result
  },
  head: () => ({ meta: [{ title: '密码与安全 · 个人设置' }] }),
  component: SecurityPage,
})

function SecurityPage() {
  const { session } = Route.useRouteContext()

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">密码与安全</h2>
        <p className="mt-1 break-all text-body-regular text-text-secondary">
          {session?.email}
        </p>
      </div>

      <SecuritySection />

      <PasswordSection />

      <SessionsSection />

      <SsoSection />

      <DangerZoneSection />
    </div>
  )
}

/* ---------------------------------------------------------- login & security */

interface PasskeyRow {
  id: string
  name?: string | null
  createdAt?: string | Date | null
}

function SecuritySection() {
  // 重发验证邮件很少用到，点按钮时再现算，不在打开设置页时占 CPU
  const pow = usePowHeaders(false)
  const authQuery = useQuery(loginConfigQuery)
  const { session } = Route.useRouteContext()
  const passkeyEnabled = authQuery.data?.passkey.enabled ?? false
  const verificationRequired =
    authQuery.data?.emailPassword.verificationRequired ?? false

  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([])
  const [loading, setLoading] = useState(false)
  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)
  const [sending, setSending] = useState(false)
  const [supported, setSupported] = useState(true)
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
    try {
      const result = await authClient.passkey.listUserPasskeys()
      if (result.error) return
      setPasskeys(result.data)
    } catch {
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
        toast.error(result.error.message ?? '绑定 Passkey 失败')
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
        {verificationRequired && !session?.emailVerified ? (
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
      {!verificationRequired ? (
        <p className="mt-1 text-caption-1-regular text-text-tertiary">
          当前站点未强制要求验证邮箱，账号可正常使用全部功能。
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
            {!loading && passkeys.length === 0 ? (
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

/* ------------------------------------------------------------- password ui */

function PasswordSection() {
  const authQuery = useQuery(loginConfigQuery)
  // 站点关闭邮箱密码登录时没有可改的密码；纯 OAuth / Passkey 账号同样如此
  const emailEnabled = authQuery.data?.emailPassword.enabled ?? false
  const { session } = Route.useRouteContext()

  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [revokeOthers, setRevokeOthers] = useState(true)
  const [saving, setSaving] = useState(false)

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

/* ------------------------------------------------------------- sessions ui */

interface SessionRow {
  id: string
  token: string
  userAgent?: string | null
  ipAddress?: string | null
  createdAt: string | Date
  updatedAt?: string | Date | null
  expiresAt: string | Date
}

/** 把 UA 压成人能读的设备名；识别不出就截断原文，避免长串撑爆列表 */
function describeDevice(userAgent: string | null | undefined): string {
  const ua = userAgent?.trim()
  if (!ua) return '未知设备'
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : '浏览器'
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X/.test(ua)
      ? 'macOS'
      : /Android/.test(ua)
        ? 'Android'
        : /iPhone|iPad/.test(ua)
          ? 'iOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  return os ? `${browser} · ${os}` : browser
}

function SessionsSection() {
  const [rows, setRows] = useState<SessionRow[]>([])
  const [loading, setLoading] = useState(true)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [revokingOthers, setRevokingOthers] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const result = await authClient.listSessions()
      if (result.error) {
        toast.error(result.error.message ?? '读取登录设备失败')
        return
      }
      setRows(result.data)
    } catch {
      toast.error('读取登录设备失败，请检查网络后重试')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function revoke(token: string) {
    if (revoking) return
    setRevoking(token)
    try {
      const { error } = await authClient.revokeSession({ token })
      if (error) {
        toast.error(error.message ?? '退出该设备失败')
        return
      }
      toast.success('该设备已下线')
      await load()
    } catch {
      toast.error('退出该设备失败，请检查网络后重试')
    } finally {
      setRevoking(null)
    }
  }

  async function revokeOthers() {
    if (revokingOthers) return
    setRevokingOthers(true)
    try {
      const { error } = await authClient.revokeOtherSessions()
      if (error) {
        toast.error(error.message ?? '操作失败')
        return
      }
      toast.success('其他设备已全部下线')
      await load()
    } catch {
      toast.error('操作失败，请检查网络后重试')
    } finally {
      setRevokingOthers(false)
    }
  }

  return (
    <PageSection
      title="登录设备"
      description="列出当前账号的所有有效会话；发现陌生设备时立即让它下线"
      actions={
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiRefreshLine}
          onClick={() => void revokeOthers()}
          disabled={revokingOthers || rows.length <= 1}
        >
          {revokingOthers ? '处理中…' : '退出其他设备'}
        </Button>
      }
    >
      {loading ? (
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> 加载中…
        </div>
      ) : rows.length === 0 ? (
        <p className="text-caption-1-regular text-text-tertiary">
          没有读取到有效会话。
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((row) => (
            <div
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
            >
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-body-medium text-text-primary">
                  {describeDevice(row.userAgent)}
                </span>
                <span className="text-caption-1-regular text-text-tertiary">
                  {row.ipAddress ? `${row.ipAddress} · ` : ''}
                  登录于 {formatDateTime(new Date(row.createdAt).getTime())}
                </span>
              </div>
              <Button
                size="small"
                variant="ghost"
                onClick={() => void revoke(row.token)}
                disabled={revoking === row.token}
              >
                {revoking === row.token ? '处理中…' : '退出'}
              </Button>
            </div>
          ))}
        </div>
      )}
    </PageSection>
  )
}

/* ------------------------------------------------------------- third-party sso */

type SsoKind = 'email' | 'google' | 'github' | 'oidc'

interface SsoAccount {
  id: string
  providerId: string
  label: string
  kind: SsoKind
  linkedAt: number
  enabled: boolean
  removable: boolean
}

const SSO_ICONS: Record<SsoKind, ComponentType<{ className?: string }>> = {
  email: RiMailLine,
  google: RiGoogleLine,
  github: RiGithubLine,
  oidc: RiLinkM,
}

/** OAuth 回调失败时 better-auth 会带 `?error=<code>` 回到本页 */
const SSO_ERROR_MESSAGES: Record<string, string> = {
  email_does_not_match: '该平台账号的邮箱与本站不一致，无法绑定',
  account_already_linked_to_different_user: '该平台账号已绑定到其他用户',
  unable_to_link_account: '绑定失败，请确认该平台账号可用后重试',
  oauth_provider_not_found: '该登录方式已被管理员停用',
  state_not_found: '绑定请求已过期，请重新发起',
  access_denied: '已取消授权',
}

function SsoSection() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const search = Route.useSearch()

  const query = useQuery({
    queryKey: queryKeys.ssoAccounts,
    queryFn: async () => unwrap(await listSsoAccountsFn()),
    staleTime: 20_000,
  })

  const [busy, setBusy] = useState<string | null>(null)
  const [unlinking, setUnlinking] = useState<SsoAccount | null>(null)
  // 同一次回调只提示一遍（清查询串前可能有多次渲染）
  const handled = useRef<string | null>(null)

  useEffect(() => {
    const key = search.error
      ? `error:${search.error}`
      : search.linked
        ? `linked:${search.linked}`
        : null
    if (!key || handled.current === key) return
    handled.current = key
    if (search.error) {
      toast.error(
        SSO_ERROR_MESSAGES[search.error] ?? `绑定失败（${search.error}）`,
      )
    } else {
      toast.success('已绑定第三方账号')
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.ssoAccounts })
    // 清掉查询串，避免刷新页面时重复提示
    void navigate({
      to: '/settings/security',
      search: { linked: undefined, error: undefined },
      replace: true,
    })
  }, [search.linked, search.error, navigate, queryClient])

  async function bind(providerId: string) {
    if (busy) return
    setBusy(providerId)
    try {
      const { error } = await authClient.linkSocial({
        provider: providerId,
        callbackURL: `/settings/security?linked=${encodeURIComponent(providerId)}`,
        errorCallbackURL: '/settings/security',
      })
      // 成功时浏览器已经跳去目标平台，这里只处理没能发起授权的情况
      if (error) toast.error(error.message ?? '发起绑定失败，请稍后重试')
    } catch {
      toast.error('发起绑定失败，请检查网络后重试')
    } finally {
      setBusy(null)
    }
  }

  async function unlink(row: SsoAccount) {
    const result = await unlinkSsoAccountFn({ data: { accountId: row.id } })
    if (!result.ok) {
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    toast.success('已解绑')
    setUnlinking(null)
    await query.refetch()
  }

  const accounts = query.data?.accounts ?? []
  const bindable = query.data?.bindable ?? []

  return (
    <PageSection
      title="第三方账号"
      description="绑定外部账号后，可直接通过对应平台快捷登录本站。为避免无法登录，请至少保留一种可用的登录方式"
      actions={
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiRefreshLine}
          onClick={() => void query.refetch()}
        >
          刷新状态
        </Button>
      }
    >
      {query.isLoading ? (
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> 加载中…
        </div>
      ) : null}

      {query.isError ? (
        <ErrorState
          compact
          title="读取登录方式失败"
          error={query.error}
          onRetry={() => void query.refetch()}
          className="py-4"
        />
      ) : null}

      {query.data ? (
        <div className="flex flex-col gap-2">
          {accounts.length === 0 ? (
            <p className="text-caption-1-regular text-text-tertiary">
              暂未关联任何外部登录账号。
            </p>
          ) : null}

          {accounts.map((row) => {
            const Icon = SSO_ICONS[row.kind]
            return (
              <div
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Icon
                    className="size-4 shrink-0 text-foreground-icon-primary"
                    aria-hidden
                  />
                  <span className="truncate text-body-medium text-text-primary">
                    {row.label}
                  </span>
                  {row.kind === 'email' ? <Chip color="gray">本站</Chip> : null}
                  {!row.enabled ? <Chip color="yellow">已停用</Chip> : null}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-caption-1-regular text-text-tertiary">
                    绑定于 {new Date(row.linkedAt).toLocaleDateString('zh-CN')}
                  </span>
                  {row.kind === 'email' ? null : row.removable ? (
                    <Button
                      size="small"
                      variant="ghost"
                      onClick={() => setUnlinking(row)}
                    >
                      解绑
                    </Button>
                  ) : (
                    <span className="text-caption-1-regular text-text-tertiary">
                      需保留至少一种登录方式
                    </span>
                  )}
                </div>
              </div>
            )
          })}

          {bindable.length > 0 ? (
            <div className="mt-2 flex flex-col gap-2">
              <p className="text-caption-1-semibold text-text-secondary">
                可绑定
              </p>{' '}
              {bindable.map((option) => {
                const Icon = SSO_ICONS[option.kind]
                return (
                  <div
                    key={option.providerId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border-button-default px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Icon
                        className="size-4 shrink-0 text-foreground-icon-tertiary"
                        aria-hidden
                      />
                      <span className="truncate text-body-medium text-text-secondary">
                        {option.label}
                      </span>
                      {option.kind === 'oidc' ? (
                        <code
                          className="font-mono text-caption-1-regular text-text-tertiary"
                          dir="ltr"
                        >
                          {option.providerId}
                        </code>
                      ) : null}
                    </div>
                    <Button
                      size="small"
                      variant="secondary"
                      leadingIcon={RiLinkM}
                      onClick={() => void bind(option.providerId)}
                      disabled={busy === option.providerId}
                    >
                      {busy === option.providerId ? '跳转中…' : '绑定'}
                    </Button>
                  </div>
                )
              })}
            </div>
          ) : null}

          {bindable.length === 0 &&
          !accounts.some((row) => row.kind !== 'email') ? (
            <p className="text-caption-1-regular text-text-tertiary">
              当前站点暂未开放可绑定的第三方登录方式。
            </p>
          ) : null}

          {accounts.some((row) => row.kind !== 'email') ? (
            <p className="mt-1 text-caption-1-regular text-text-tertiary">
              解绑仅影响本站登录方式，不会注销你在该平台的账号。
            </p>
          ) : null}
        </div>
      ) : null}

      <AlertDialog
        isOpen={Boolean(unlinking)}
        onOpenChange={(open) => {
          if (!open) setUnlinking(null)
        }}
        title="解绑登录账号"
        description={
          unlinking
            ? `解绑后将无法再用「${unlinking.label}」登录本站，确定继续吗？`
            : ''
        }
        confirmLabel="解绑"
        cancelLabel="取消"
        pendingLabel="解绑中…"
        onConfirm={async () => {
          if (unlinking) await unlink(unlinking)
        }}
      />
    </PageSection>
  )
}

/* --------------------------------------------------------------- danger zone */

/**
 * 注销账号的三次确认。
 *
 * 每一步都要求用户做一次显式动作，中途没有「默认通过」的路径：
 *   1. 阅读后果 → 点「我已了解，继续」
 *   2. 输入账号邮箱 → 点「继续」
 *   3. 输入当前密码（有密码的账号）→ 点「永久注销」
 *
 * 服务端会再校验一次（三次计数 + 邮箱一致 + 密码），前端这层只是让误操作
 * 在最后一步之前就能被拦住。
 */
const DELETE_STEPS = [
  {
    title: '注销账号（第 1 / 3 步）',
    description: '这一步之后无法撤销，请先确认你真的不再需要这个账号。',
  },
  {
    title: '确认账号邮箱（第 2 / 3 步）',
    description: '输入当前账号的邮箱地址，确认你注销的是正确的账号。',
  },
  {
    title: '验证身份（第 3 / 3 步）',
    description: '输入当前登录密码完成最后一次确认。',
  },
] as const

function DangerZoneSection() {
  const { session } = Route.useRouteContext()
  const queryClient = useQueryClient()
  const router = useRouter()
  const navigate = useNavigate()

  // 与「第三方账号」共用缓存：用它判断账号有没有可校验的密码
  const ssoQuery = useQuery({
    queryKey: queryKeys.ssoAccounts,
    queryFn: async () => unwrap(await listSsoAccountsFn()),
    staleTime: 20_000,
  })
  const hasPassword = (ssoQuery.data?.accounts ?? []).some(
    (row) => row.providerId === 'credential',
  )

  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [deleting, setDeleting] = useState(false)

  const emailMatches =
    email.trim().toLowerCase() === (session?.email ?? '').trim().toLowerCase()

  function reset() {
    setOpen(false)
    setStep(1)
    setEmail('')
    setPassword('')
    setDeleting(false)
  }

  function canAdvance() {
    if (deleting) return false
    if (step === 1) return true
    if (step === 2) return emailMatches
    return hasPassword ? password.length > 0 : true
  }

  async function submit() {
    if (deleting) return
    if (step < 3) {
      setStep((prev) => (prev + 1) as 1 | 2 | 3)
      return
    }

    setDeleting(true)
    try {
      const result = await deleteAccountFn({
        data: {
          confirmations: 3,
          email: email.trim(),
          ...(hasPassword ? { password } : {}),
        },
      })
      if (!result.ok) {
        toast.error(result.error.message)
        setDeleting(false)
        return
      }
      // 会话行已随账号删除，清掉本地用户数据后再回登录页
      clearUserCaches(queryClient)
      await router.invalidate().catch(() => undefined)
      toast.success('账号已注销')
      await navigate({ to: '/login' })
    } catch {
      toast.error('注销失败，请检查网络后重试')
      setDeleting(false)
    }
  }

  const current = DELETE_STEPS[step - 1]

  return (
    <PageSection
      title="注销账号"
      description="永久删除账号及其全部数据：邮箱地址、邮件正文与附件、API Key、Telegram 绑定与登录会话都会一并清除，且无法恢复"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-error-default bg-notification-error-background px-3 py-3">
        <div className="flex min-w-0 items-start gap-2">
          <RiErrorWarningLine
            className="mt-0.5 size-4 shrink-0 text-notification-error-foreground"
            aria-hidden
          />
          <p className="text-caption-1-regular text-text-secondary">
            注销后该邮箱地址会被释放，其他人可以重新注册；
            <br className="hidden sm:block" />
            升级码兑换记录、等级与配额都会清零，客服无法代为恢复。
          </p>
        </div>
        <Button
          variant="danger"
          leadingIcon={RiDeleteBinLine}
          onClick={() => setOpen(true)}
          disabled={ssoQuery.isLoading}
        >
          注销当前账户
        </Button>
      </div>

      <Modal
        isOpen={open}
        onOpenChange={(next) => {
          if (!next) reset()
        }}
        size="sm"
        role="alertdialog"
        isDismissable={false}
        isKeyboardDismissDisabled={deleting}
      >
        <ModalHeader
          title={current.title}
          description={current.description}
          icon={RiErrorWarningLine}
          tone="danger"
          showCloseButton={false}
        >
          <div className="mt-2">
            <Chip color={step === 3 ? 'rose' : 'gray'}>
              第 {step} / 3 次确认
            </Chip>
          </div>
        </ModalHeader>

        <ModalBody>
          {step === 1 ? (
            <ul className="flex list-disc flex-col gap-1.5 ps-5 text-caption-1-regular text-text-secondary">
              <li>全部邮箱与其中的邮件、附件会立即删除，无法找回</li>
              <li>API Key、Telegram 绑定、Passkey 与登录会话一并失效</li>
              <li>当前等级、配额与升级码兑换记录清零</li>
              <li>邮箱地址重新开放注册，可能被他人占用</li>
            </ul>
          ) : step === 2 ? (
            <div className="flex flex-col gap-2">
              <p className="text-caption-1-regular text-text-tertiary">
                请输入
                <span className="mx-1 font-mono text-text-secondary" dir="ltr">
                  {session?.email}
                </span>
                以确认。
              </p>
              <Input
                label="账号邮箱"
                value={email}
                onChange={setEmail}
                autoCorrect="off"
                spellCheck="false"
                autoComplete="off"
                inputMode="email"
              />
              {email.length > 0 && !emailMatches ? (
                <p className="text-caption-1-regular text-text-error-primary">
                  与当前账号邮箱不一致。
                </p>
              ) : null}
            </div>
          ) : hasPassword ? (
            <Input
              label="当前登录密码"
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
            />
          ) : (
            <p className="text-caption-1-regular text-text-secondary">
              你的账号没有密码（通过第三方登录或
              Passkey）。点击「永久注销」即完成最后一次确认。
            </p>
          )}
        </ModalBody>

        <ModalFooter>
          <Button
            variant="secondary"
            onClick={() => {
              if (step === 1) {
                reset()
                return
              }
              setStep((prev) => (prev - 1) as 1 | 2 | 3)
            }}
            disabled={deleting}
          >
            {step === 1 ? '取消' : '上一步'}
          </Button>
          <Button
            variant="danger"
            onClick={() => void submit()}
            disabled={!canAdvance()}
            aria-busy={deleting || undefined}
          >
            {deleting
              ? '注销中…'
              : step === 1
                ? '我已了解，继续'
                : step === 2
                  ? '继续'
                  : '永久注销'}
          </Button>
        </ModalFooter>
      </Modal>
    </PageSection>
  )
}
