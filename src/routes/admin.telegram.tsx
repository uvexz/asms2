import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  RiFileCopyLine,
  RiRefreshLine,
  RiSaveLine,
  RiSendPlaneLine,
  RiTelegram2Line,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { Switch } from '#/components/base/switch/switch'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { KeyValue, PageSection } from '#/components/admin/ui'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import {
  adminDeleteTelegramWebhookFn,
  adminGetTelegramFn,
  adminRegisterTelegramWebhookFn,
  adminSaveTelegramFn,
  adminTestTelegramFn,
} from '#/server/fns/telegram'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/telegram')({
  head: pageHead('Telegram · 管理后台'),
  component: AdminTelegram,
})

function AdminTelegram() {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.admin.telegram,
    queryFn: async () => unwrap(await adminGetTelegramFn()),
  })

  const [enabled, setEnabled] = useState(false)
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)

  useEffect(() => {
    if (query.data) setEnabled(query.data.enabled)
  }, [query.data])

  const data = query.data

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('已复制')
    } catch {
      toast.error('复制失败，请手动选择')
    }
  }

  async function save(options: { regenerateSecret?: boolean } = {}) {
    setSaving(true)
    const result = await adminSaveTelegramFn({
      data: {
        enabled,
        ...(token.trim() ? { botToken: token.trim() } : {}),
        ...(options.regenerateSecret ? { regenerateSecret: true } : {}),
      },
    })
    setSaving(false)
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    setToken('')
    queryClient.setQueryData(queryKeys.admin.telegram, result.data)
    toast.success('已保存')
  }

  async function registerWebhook() {
    setBusy('register')
    const result = await adminRegisterTelegramWebhookFn()
    setBusy(null)
    if (!result.ok) {
      toast.error(result.error.message)
      await query.refetch()
      return
    }
    toast.success('Webhook 已注册')
    await query.refetch()
  }

  async function removeWebhook() {
    setBusy('remove')
    const result = await adminDeleteTelegramWebhookFn()
    setBusy(null)
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    toast.success('Webhook 已取消')
    await query.refetch()
  }

  async function sendTest() {
    setBusy('test')
    const result = await adminTestTelegramFn()
    setBusy(null)
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    toast.success(`已发送 ${result.data.sent} 条测试消息`)
  }

  if (query.isError) {
    return (
      <ErrorState
        error={query.error}
        title="Telegram 配置加载失败"
        onRetry={() => void query.refetch()}
      />
    )
  }

  if (!data) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="size-6" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title="Telegram 机器人"
        description="配置 Telegram 机器人以启用邮件推送与快捷管理；保存凭据后，请点击下方「注册 / 更新」完成回调绑定"
        actions={
          <Button
            leadingIcon={RiSaveLine}
            onClick={() => void save()}
            disabled={saving}
          >
            {saving ? '保存中…' : '保存配置'}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <Switch isSelected={enabled} onChange={setEnabled}>
              启用 Telegram 机器人
            </Switch>
            <Chip color={data.enabled ? 'lime' : 'gray'}>
              {data.enabled ? '已启用' : '未启用'}
            </Chip>
            {data.botUsername ? (
              <span className="text-caption-1-regular text-text-tertiary">
                机器人：<span dir="ltr">@{data.botUsername}</span>
                {data.botId ? `（id ${data.botId}）` : ''}
              </span>
            ) : null}
          </div>

          <Input
            label="Bot Token"
            type="password"
            placeholder="123456789:AA..."
            value={token}
            onChange={setToken}
            inputDir="ltr"
            hint={
              data.hasToken
                ? `已保存 Token（末四位 ${data.tokenLast4 ?? '****'}）；留空表示不修改`
                : '在 @BotFather 用 /newbot 创建后获取'
            }
          />

          {data.lastError ? (
            <div className="rounded-xl border border-border-error-default bg-status-rose-background px-3 py-2">
              <p className="text-caption-1-regular text-status-rose-text">
                最近错误
                {data.lastErrorAt
                  ? `（${formatDateTime(data.lastErrorAt)}）`
                  : ''}
                ：{data.lastError}
              </p>
            </div>
          ) : null}
        </div>
      </PageSection>

      <PageSection
        title="Webhook"
        description="用于接收机器人消息交互；若更换站点域名或重置签名密钥，请务必重新点击「注册 / 更新」"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              size="small"
              variant="secondary"
              leadingIcon={RiRefreshLine}
              onClick={() => void registerWebhook()}
              disabled={busy !== null}
            >
              {busy === 'register' ? '注册中…' : '注册 / 更新'}
            </Button>
            <Button
              size="small"
              variant="secondary"
              leadingIcon={RiSendPlaneLine}
              onClick={() => void sendTest()}
              disabled={busy !== null}
            >
              {busy === 'test' ? '发送中…' : '发送测试消息'}
            </Button>
            <Button
              size="small"
              variant="ghost"
              onClick={() => void removeWebhook()}
              disabled={busy !== null || !data.webhookUrl}
            >
              取消注册
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-1">
          <KeyValue
            label="期望地址"
            value={
              data.expectedUrl ? (
                <span className="font-mono text-caption-1-medium" dir="ltr">
                  {data.expectedUrl}
                </span>
              ) : (
                '未配置站点地址'
              )
            }
          />
          <KeyValue
            label="已注册"
            value={
              data.webhookUrl ? (
                <span className="font-mono text-caption-1-medium" dir="ltr">
                  {data.webhookUrl}
                </span>
              ) : (
                '未注册'
              )
            }
          />
          <KeyValue
            label="注册时间"
            value={data.webhookSetAt ? formatDateTime(data.webhookSetAt) : '—'}
          />
          <KeyValue
            label="Secret 末四位"
            value={data.webhookSecretLast4 ?? '未生成'}
          />
        </div>

        {!data.expectedUrl ? (
          <p className="mt-3 text-caption-1-regular text-status-orange-text">
            请先前往「站点信息」填写可公网访问的 HTTPS
            站点地址，系统才能生成有效的回调链接。
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="small"
            variant="ghost"
            onClick={() => setConfirmReset(true)}
            disabled={saving}
          >
            重置 Webhook Secret
          </Button>
          <span className="text-caption-1-regular text-text-tertiary">
            重置后旧地址立即失效，需要重新注册
          </span>
        </div>
      </PageSection>

      <PageSection
        title="接入步骤"
        description="按以下步骤即可完成机器人配置并启用通知（进阶排障可参阅项目 docs/telegram.md）"
      >
        <ol className="flex list-decimal flex-col gap-2 ps-5 text-caption-1-regular text-text-secondary">
          <li>
            在 Telegram 找 <span className="font-mono">@BotFather</span>，发送{' '}
            <span className="font-mono">/newbot</span> 获取 Bot Token。
          </li>
          <li>把 Token 填到上面并保存，打开「启用」开关。</li>
          <li>
            确认「站点信息」中的站点地址为可公网访问的 HTTPS 网址（Telegram
            不支持 HTTP）。
          </li>
          <li>点「注册 / 更新」，看到已注册地址即成功。</li>
          <li>
            用户到「个人设置 → Telegram 通知」生成绑定码，在机器人里发送{' '}
            <span className="font-mono">/bind 绑定码</span> 完成绑定。
          </li>
          <li>用「发送测试消息」验证管理员自己已绑定的会话能收到。</li>
        </ol>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            size="small"
            variant="secondary"
            leadingIcon={RiFileCopyLine}
            onClick={() => void copy(data.webhookPath)}
          >
            复制 Webhook 路径
          </Button>
          <span
            className="min-w-0 break-all font-mono text-caption-1-regular text-text-tertiary"
            dir="ltr"
          >
            {data.webhookPath}
          </span>
          <RiTelegram2Line
            className="size-4 text-foreground-icon-tertiary"
            aria-hidden
          />
        </div>
      </PageSection>

      <AlertDialog
        isOpen={confirmReset}
        onOpenChange={setConfirmReset}
        title="重置 Webhook Secret"
        description="重置后旧回调地址立即失效，Telegram 推送会中断，直到重新注册 Webhook。确定继续吗？"
        confirmLabel="重置"
        cancelLabel="取消"
        pendingLabel="处理中…"
        onConfirm={async () => {
          setConfirmReset(false)
          await save({ regenerateSecret: true })
        }}
      />
    </div>
  )
}
