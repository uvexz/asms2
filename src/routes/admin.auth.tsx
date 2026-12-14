import { useEffect, useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RiAddLine, RiDeleteBinLine, RiEditLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'
import { EmptyHint, PageSection } from '#/components/admin/ui'
import { ErrorState } from '#/components/application/errors/error-state'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import {
  adminDeleteLoginMethodFn,
  adminListLoginMethodsFn,
  adminSetEmailDomainWhitelistFn,
  adminSetEmailVerificationFn,
  adminUpdateLoginMethodFn,
} from '#/server/fns/admin'

import { DomainWhitelistPanel } from '#/components/admin/auth/domain-whitelist-panel'
import {
  AddMethodModal,
  EditMethodModal,
} from '#/components/admin/auth/method-modals'
import { CallbackUrl } from '#/components/admin/auth/callback-url'
import {
  METHOD_ORDER,
  isOAuth,
  methodMeta,
} from '#/components/admin/auth/constants'
import type { LoginMethodRow } from '#/components/admin/auth/constants'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/auth')({
  head: pageHead('登录设置 · 管理后台'),
  component: AdminAuth,
})

function AdminAuth() {
  const queryClient = useQueryClient()
  const router = useRouter()
  const query = useQuery({
    queryKey: queryKeys.admin.loginMethods,
    queryFn: async () => unwrap(await adminListLoginMethodsFn()),
  })

  const [addOpen, setAddOpen] = useState(false)
  const [editing, setEditing] = useState<LoginMethodRow | null>(null)
  const [deleting, setDeleting] = useState<LoginMethodRow | null>(null)
  const [confirmDisable, setConfirmDisable] = useState<LoginMethodRow | null>(
    null,
  )
  const [whitelistSaving, setWhitelistSaving] = useState(false)
  // 服务端未配置 BETTER_AUTH_URL 时用当前访问域名兜底;effect 保证 SSR 期间不读 window
  const [origin, setOrigin] = useState('')

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  const data = query.data
  const methods = data?.methods ?? []
  const baseUrl = (data?.authBaseUrl || origin).replace(/\/$/, '')
  const usedKinds = new Set(methods.map((item) => item.kind))
  // 通用 OIDC 支持多条，始终可以继续添加
  const available = METHOD_ORDER.filter(
    (kind) => kind === 'oidc' || !usedKinds.has(kind),
  )

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.admin.loginMethods,
      }),
      // 登录页/找回密码页的按钮来自独立查询与根 loader，两处都要刷新；sessionQuery 也可能受验证开关影响
      queryClient.invalidateQueries({
        queryKey: queryKeys.publicLoginConfig,
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.session,
      }),
    ])
    await router.invalidate()
  }

  function toggle(method: LoginMethodRow, enabled: boolean) {
    if (!enabled) {
      setConfirmDisable(method)
      return
    }
    void applyToggle(method, enabled)
  }

  async function applyToggle(method: LoginMethodRow, enabled: boolean) {
    const result = await adminUpdateLoginMethodFn({
      data: { id: method.id, enabled },
    })
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    toast.success(enabled ? '已启用' : '已停用')
    await refresh()
  }

  async function setVerification(enabled: boolean) {
    const result = await adminSetEmailVerificationFn({ data: { enabled } })
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    toast.success(enabled ? '邮箱验证已开启' : '邮箱验证已关闭')
    await refresh()
  }

  async function remove() {
    if (!deleting) return
    const result = await adminDeleteLoginMethodFn({ data: { id: deleting.id } })
    if (!result.ok) {
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    toast.success('登录方式已删除')
    setDeleting(null)
    await refresh()
  }

  /**
   * 白名单每次变更都整体提交（开关 + 列表），服务端归一后再回填。
   * 返回是否成功，面板据此决定要不要清空输入框。
   */
  async function saveWhitelist(
    enabled: boolean,
    domains: string[],
  ): Promise<boolean> {
    if (whitelistSaving) return false
    setWhitelistSaving(true)
    try {
      const result = await adminSetEmailDomainWhitelistFn({
        data: { enabled, domains },
      })
      if (!result.ok) {
        toast.error(result.error.message)
        return false
      }
      // 整个「提交 + 重新拉取」期间保持锁定：整体重写的语义下，
      // 两次并发操作会让后一次用旧列表覆盖前一次。
      await refresh()
      toast.success('白名单配置已保存')
      return true
    } finally {
      setWhitelistSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title="登录设置"
        description="管理用户可用的登录与注册方式（至少保留一种）。添加或编辑第三方登录时,面板会显示完整回调地址,可直接复制到服务商控制台"
        actions={
          <Button
            leadingIcon={RiAddLine}
            onClick={() => setAddOpen(true)}
            disabled={query.isLoading || available.length === 0}
          >
            添加登录方式
          </Button>
        }
      >
        {query.isLoading ? (
          <div className="flex justify-center py-8">
            <Spinner className="size-5" />
          </div>
        ) : null}

        {query.isError ? (
          <ErrorState
            error={query.error}
            title="登录方式加载失败"
            onRetry={() => void query.refetch()}
          />
        ) : null}

        {!query.isLoading && !query.isError && methods.length === 0 ? (
          <EmptyHint>还没有登录方式，先添加一种</EmptyHint>
        ) : null}

        <div className="flex flex-col gap-3">
          {methods.map((method) => {
            const meta = methodMeta(method.kind)
            const Icon = meta.icon
            const detail = isOAuth(method.kind)
              ? [
                  method.clientId
                    ? `Client ID 末四位 ${method.clientId.slice(-4)}`
                    : '未填写 Client ID',
                  method.issuer ?? null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : method.kind === 'email'
                ? `邮箱验证：${data?.emailVerification.enabled ? '已开启' : '已关闭'} · 注册域名白名单：${data?.emailDomainWhitelist.enabled ? '已开启' : '已关闭'}`
                : meta.hint

            return (
              <div
                key={method.id}
                className="flex flex-col gap-3 rounded-2xl border border-border-button-default p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="flex size-9 items-center justify-center rounded-xl bg-accent-50 text-accent-700">
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-body-medium text-text-primary">
                        {method.displayName || meta.label}
                      </p>
                      <p className="truncate text-caption-1-regular text-text-tertiary">
                        {detail}
                      </p>
                    </div>
                    <Chip color={method.enabled ? 'lime' : 'gray'}>
                      {method.enabled ? '已启用' : '已停用'}
                    </Chip>
                    {method.hasSecret ? <Chip color="blue">已配置</Chip> : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-caption-1-regular text-text-secondary">
                      启用
                      <Switch
                        isSelected={method.enabled}
                        onChange={(value) => void toggle(method, value)}
                      />
                    </label>
                    {isOAuth(method.kind) ? (
                      <Button
                        size="small"
                        variant="secondary"
                        leadingIcon={RiEditLine}
                        onClick={() => setEditing(method)}
                      >
                        编辑
                      </Button>
                    ) : null}
                    <Button
                      size="small"
                      variant="ghost"
                      aria-label={`删除登录方式 ${method.displayName || meta.label}`}
                      onClick={() => setDeleting(method)}
                    >
                      <RiDeleteBinLine className="size-4" aria-hidden />
                    </Button>
                  </div>
                </div>

                {isOAuth(method.kind) ? (
                  <CallbackUrl
                    providerId={method.providerId}
                    baseUrl={baseUrl}
                  />
                ) : null}

                {method.kind === 'email' ? (
                  <>
                    <div className="flex flex-col gap-1 border-t border-separator-border pt-3">
                      <label className="flex items-center justify-between gap-2">
                        <span className="text-body-regular text-text-secondary">
                          开启邮箱验证
                        </span>
                        <Switch
                          isSelected={data?.emailVerification.enabled ?? false}
                          onChange={(value) => void setVerification(value)}
                          isDisabled={
                            !data?.emailVerification.canSend &&
                            !data?.emailVerification.enabled
                          }
                          aria-label="开启邮箱验证"
                        />
                      </label>
                      <p className="text-caption-1-regular text-text-tertiary">
                        {data?.emailVerification.canSend
                          ? '开启后，未验证邮箱的用户需先点击邮件链接完成验证，方可进入邮箱使用。'
                          : '请先在「发信服务」和「域名管理」中配置好可发信的已验证域名，才能开启邮箱验证。'}
                      </p>
                    </div>

                    <DomainWhitelistPanel
                      whitelist={
                        data?.emailDomainWhitelist ?? {
                          enabled: false,
                          domains: [],
                        }
                      }
                      saving={whitelistSaving}
                      onSave={saveWhitelist}
                    />
                  </>
                ) : null}
              </div>
            )
          })}
        </div>
      </PageSection>

      <AddMethodModal
        open={addOpen}
        onOpenChange={setAddOpen}
        available={available}
        baseUrl={baseUrl}
        onCreated={() => void refresh()}
      />

      <EditMethodModal
        method={editing}
        baseUrl={baseUrl}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        onSaved={() => void refresh()}
      />

      <AlertDialog
        isOpen={Boolean(confirmDisable)}
        onOpenChange={(open) => {
          if (!open) setConfirmDisable(null)
        }}
        title="停用登录方式"
        description={
          confirmDisable
            ? `确定停用「${confirmDisable.displayName || methodMeta(confirmDisable.kind).label}」吗？停用后用户不能再通过该方式登录。`
            : ''
        }
        confirmLabel="停用"
        cancelLabel="取消"
        pendingLabel="处理中…"
        onConfirm={async () => {
          const target = confirmDisable
          setConfirmDisable(null)
          if (target) await applyToggle(target, false)
        }}
      />

      <AlertDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title="删除登录方式"
        description={
          deleting
            ? `确定删除「${deleting.displayName || methodMeta(deleting.kind).label}」吗？该方式的用户凭证会保留，重新添加后可继续登录。`
            : ''
        }
        confirmLabel="删除"
        cancelLabel="取消"
        pendingLabel="删除中…"
        onConfirm={remove}
      />
    </div>
  )
}

/* -------------------------------------------------- email domain whitelist */
