import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import {
  RiDeleteBinLine,
  RiFileCopyLine,
  RiRefreshLine,
  RiSaveLine,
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
import { authClient } from '#/lib/auth-client'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import {
  createTelegramBindCodeFn,
  telegramStatusFn,
  unbindTelegramFn,
  updateTelegramNotifyFn,
} from '#/server/fns/telegram'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/settings/profile')({
  head: pageHead('个人资料 · 个人设置'),
  component: ProfilePage,
})

function ProfilePage() {
  const { session } = Route.useRouteContext()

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
        toast.error(error.message ?? '保存失败')
        return
      }
      toast.success('资料已更新')
    } catch {
      toast.error('保存失败，请检查网络后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">个人资料</h2>
        <p className="mt-1 break-all text-body-regular text-text-secondary">
          {session?.email}
        </p>
      </div>

      <PageSection title="资料">
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label="昵称"
            value={name}
            onChange={setName}
            className="max-w-xs"
          />
          <Button
            leadingIcon={RiSaveLine}
            onClick={saveProfile}
            disabled={saving}
          >
            {saving ? '保存中…' : '保存'}
          </Button>
        </div>
      </PageSection>

      <TelegramSection />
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
        toast.error(result.error.message)
        return
      }
      setCode(result.data)
    } catch {
      toast.error('生成绑定码失败，请检查网络后重试')
    } finally {
      setGenerating(false)
    }
  }

  async function toggleNotify(link: TelegramLinkView, enabled: boolean) {
    const result = await updateTelegramNotifyFn({
      data: { linkId: link.id, notifyEnabled: enabled },
    })
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    await status.refetch()
  }

  async function changeScope(link: TelegramLinkView, scope: TelegramScope) {
    const result = await updateTelegramNotifyFn({
      data: { linkId: link.id, notifyScope: scope },
    })
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    await status.refetch()
  }

  async function unbind(link: TelegramLinkView) {
    const result = await unbindTelegramFn({ data: { linkId: link.id } })
    if (!result.ok) {
      toast.error(result.error.message)
      throw new Error(result.error.message)
    }
    toast.success('已解绑')
    setUnbinding(null)
    await status.refetch()
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('已复制')
    } catch {
      toast.error('复制失败，请手动选择')
    }
  }

  return (
    <PageSection
      title="Telegram 通知"
      description="绑定后新邮件与验证码将在 Telegram 私聊中实时提醒，也可直接在对话里创建临时邮箱和查看来信内容"
      actions={
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiRefreshLine}
          onClick={() => void status.refetch()}
        >
          刷新状态
        </Button>
      }
    >
      {status.isLoading ? (
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> 加载中…
        </div>
      ) : null}

      {status.isError ? (
        <ErrorState
          compact
          title="读取 Telegram 状态失败"
          error={status.error}
          onRetry={() => void status.refetch()}
          className="py-4"
        />
      ) : null}

      {data && !data.enabled ? (
        <p className="rounded-xl border border-border-button-default bg-background-secondary-default px-3 py-2 text-caption-1-regular text-text-secondary">
          站点暂未开启 Telegram 机器人服务，当前无法绑定。
        </p>
      ) : null}

      {data?.enabled ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-caption-1-regular text-text-tertiary">
              {data.botUsername ? (
                <>
                  机器人：
                  <span className="font-mono text-text-secondary" dir="ltr">
                    @{data.botUsername}
                  </span>
                </>
              ) : (
                '机器人已启用'
              )}
              {' · '}当前账号最多可绑定 {data.maxLinks} 个 Telegram 会话
            </p>
            <Button
              size="small"
              leadingIcon={RiTelegram2Line}
              onClick={() => void generateCode()}
              disabled={generating || data.links.length >= data.maxLinks}
            >
              {generating ? '生成中…' : '生成绑定码'}
            </Button>
          </div>

          {code ? (
            <div className="rounded-xl border border-accent-200 bg-accent-50 p-3">
              <p className="text-caption-1-regular text-accent-800">
                请在 10
                分钟内复制下方命令并在私聊中发送给机器人，或点击链接直接跳转绑定：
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
                  复制命令
                </Button>
                {code.deepLink ? (
                  <a
                    href={code.deepLink}
                    target="_blank"
                    rel="noreferrer"
                    className="text-caption-1-medium text-accent-700 underline underline-offset-2"
                  >
                    在 Telegram 中打开
                  </a>
                ) : null}
                <span className="text-caption-1-regular text-accent-700">
                  发送指令后，点击右上角「刷新状态」即可查看绑定结果
                </span>
              </div>
            </div>
          ) : null}

          {data.links.length === 0 ? (
            <p className="text-caption-1-regular text-text-tertiary">
              暂未绑定任何 Telegram
              会话。点击上方「生成绑定码」，即可开启新邮件实时推送。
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
                        {link.notifyEnabled ? '推送中' : '已暂停'}
                      </Chip>
                    </div>
                    <span className="truncate text-caption-1-regular text-text-tertiary">
                      {link.lastNotifiedAt
                        ? `最近推送 ${formatDateTime(link.lastNotifiedAt)}`
                        : '还没有推送过'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Select
                      aria-label="推送范围"
                      size="sm"
                      selectedKey={link.notifyScope}
                      onSelectionChange={(key) =>
                        void changeScope(link, key as TelegramScope)
                      }
                      className="w-36"
                    >
                      <SelectItem id="all">全部邮件</SelectItem>
                      <SelectItem id="temp">仅临时邮箱</SelectItem>
                      <SelectItem id="permanent">仅长期邮箱</SelectItem>
                    </Select>
                    <Switch
                      size="sm"
                      isSelected={link.notifyEnabled}
                      onChange={(enabled) => void toggleNotify(link, enabled)}
                    >
                      通知
                    </Switch>
                    <Button
                      size="small"
                      variant="ghost"
                      aria-label={`解绑 ${link.chatLabel}`}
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
        title="解绑 Telegram 会话"
        description={
          unbinding ? `确定不再向「${unbinding.chatLabel}」推送新邮件吗？` : ''
        }
        confirmLabel="解绑"
        cancelLabel="取消"
        pendingLabel="解绑中…"
        onConfirm={async () => {
          if (unbinding) await unbind(unbinding)
        }}
      />
    </PageSection>
  )
}
