import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RiDeleteBinLine, RiFileCopyLine, RiKey2Line } from '@remixicon/react'

import { Chip } from '#/components/base/badges/chip'
import { Button } from '#/components/base/buttons/button'
import { CloseButton } from '#/components/base/buttons/close-button'
import { Input } from '#/components/base/input/input'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { PageSection } from '#/components/application/ui/page-section'
import { authClient } from '#/lib/auth-client'
import { formatDateTime } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'

interface ApiKeyRow {
  id: string
  name?: string | null
  start?: string | null
  createdAt?: string | Date | null
  lastRequest?: string | Date | null
  enabled?: boolean | null
}

interface ApiKeyClient {
  list: () => Promise<{
    data?: { apiKeys?: ApiKeyRow[] }
    error?: { message?: string }
  }>
  create: (input: { name: string }) => Promise<{
    data?: { key?: string; id?: string }
    error?: { message?: string }
  }>
  delete: (input: {
    keyId: string
  }) => Promise<{ error?: { message?: string } }>
}

function apiKeyClient() {
  return (authClient as unknown as { apiKey: ApiKeyClient }).apiKey
}

function timeOf(value: string | Date | null | undefined): number | null {
  if (!value) return null
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? time : null
}

export function ApiKeyPanel() {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [newKey, setNewKey] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<ApiKeyRow | null>(null)

  const keysQuery = useQuery({
    queryKey: queryKeys.apiKeys,
    queryFn: async () => {
      const result = await apiKeyClient().list()
      if (result.error) {
        throw new Error(result.error.message ?? '读取 API Key 失败')
      }
      return result.data?.apiKeys ?? []
    },
  })

  async function createKey() {
    if (creating) return
    setCreating(true)
    try {
      const label = name.trim() || 'default'
      // 限流参数是 server-only 字段,由服务端插件统一配置(120 次/分钟)
      const result = await apiKeyClient().create({ name: label })
      if (result.error || !result.data?.key) {
        const message = result.error?.message ?? '创建失败'
        toast.error(
          /SESSION_NOT_FRESH|fresh/i.test(message)
            ? '当前登录已超过 24 小时，请退出后重新登录再创建 Key'
            : message,
        )
        return
      }
      const key = result.data.key
      setNewKey(key)
      setName('')
      // 立即把新 Key 追加到列表,而不是等下一次整页刷新
      queryClient.setQueryData<ApiKeyRow[]>(queryKeys.apiKeys, (old) => [
        {
          id: result.data?.id ?? key,
          name: label,
          start: key.slice(0, 6),
          createdAt: new Date(),
          enabled: true,
        },
        ...(old ?? []),
      ])
      toast.success('API Key 已创建,请立即保存')
    } catch {
      toast.error('创建失败,请检查网络后重试')
    } finally {
      setCreating(false)
    }
  }

  async function copyKey() {
    if (!newKey) return
    try {
      await navigator.clipboard.writeText(newKey)
      toast.success('已复制')
    } catch {
      toast.error('复制失败,请手动选择')
    }
  }

  async function revokeKey() {
    if (!revoking) return
    let result: Awaited<ReturnType<ReturnType<typeof apiKeyClient>['delete']>>
    try {
      result = await apiKeyClient().delete({ keyId: revoking.id })
    } catch {
      toast.error('删除失败,请检查网络后重试')
      throw new Error('API key deletion request failed')
    }
    if (result.error) {
      toast.error(result.error.message ?? '删除失败')
      throw new Error(result.error.message ?? '删除失败')
    }
    queryClient.setQueryData<ApiKeyRow[]>(queryKeys.apiKeys, (old) =>
      (old ?? []).filter((item) => item.id !== revoking.id),
    )
    setRevoking(null)
    toast.success('已吊销')
  }

  const keys = keysQuery.data ?? []

  return (
    <PageSection
      title="API Key"
      description="用于脚本、第三方程序或 Bitwarden 等客户端调用本站接口。密钥只在创建时显示一次,请妥善保存"
    >
      <div className="flex flex-wrap items-end gap-3">
        <Input
          label="名称"
          placeholder="例如:Bitwarden / 自动化脚本"
          value={name}
          onChange={setName}
          className="max-w-xs"
          inputDir="ltr"
          autoCorrect="off"
          spellCheck="false"
        />
        <Button
          leadingIcon={RiKey2Line}
          onClick={() => void createKey()}
          disabled={creating}
        >
          {creating ? '创建中...' : '创建 Key'}
        </Button>
      </div>

      {newKey ? (
        <div className="mt-3 rounded-xl border border-accent-200 bg-accent-50 p-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-caption-1-regular text-accent-800">
                请立即复制并保存此 API
                Key,关闭或刷新页面后将无法再次查看完整内容:
              </p>
              <code
                className="mt-1 block break-all font-mono text-caption-1-medium text-accent-900"
                dir="ltr"
              >
                {newKey}
              </code>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                size="xs"
                variant="secondary"
                leadingIcon={RiFileCopyLine}
                onClick={() => void copyKey()}
              >
                复制
              </Button>
              <CloseButton
                size="xs"
                aria-label="关闭密钥提示"
                onClick={() => setNewKey(null)}
              />
            </div>
          </div>
        </div>
      ) : null}

      <div className="mt-4 flex flex-col gap-2">
        {keysQuery.isLoading ? (
          <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
            <Spinner className="size-4" /> 加载 API Key...
          </div>
        ) : null}

        {keysQuery.isError ? (
          <ErrorState
            compact
            title="读取 API Key 失败"
            error={keysQuery.error}
            onRetry={() => void keysQuery.refetch()}
            className="py-4"
          />
        ) : null}

        {!keysQuery.isLoading && !keysQuery.isError && keys.length === 0 ? (
          <p className="text-caption-1-regular text-text-tertiary">
            暂未创建 API Key。需要调用接口时,在上方新建一个。
          </p>
        ) : null}

        {keys.map((key) => {
          const created = timeOf(key.createdAt)
          const lastUsed = timeOf(key.lastRequest)
          return (
            <div
              key={key.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="truncate text-body-medium text-text-primary">
                  {key.name || '未命名'}
                </span>
                <Chip color="gray" variant="caption">
                  {key.start ?? '...'}
                </Chip>
                {key.enabled === false ? (
                  <Chip color="yellow" variant="caption">
                    已停用
                  </Chip>
                ) : null}
                <span className="text-caption-1-regular text-text-tertiary">
                  {created
                    ? `创建于 ${formatDateTime(created)}`
                    : '创建时间未知'}
                  {' · '}
                  {lastUsed
                    ? `最近使用 ${formatDateTime(lastUsed)}`
                    : '尚未使用'}
                </span>
              </div>
              <Button
                size="small"
                variant="ghost"
                aria-label={`吊销 ${key.name || 'API Key'}`}
                onClick={() => setRevoking(key)}
              >
                <RiDeleteBinLine className="size-4" aria-hidden />
              </Button>
            </div>
          )
        })}
      </div>

      <AlertDialog
        isOpen={Boolean(revoking)}
        onOpenChange={(open) => {
          if (!open) setRevoking(null)
        }}
        title="吊销 API Key"
        description={
          revoking
            ? `确定吊销「${revoking.name || '未命名'}」吗?吊销后所有使用此密钥的程序将立即失去访问权限,且无法恢复。`
            : ''
        }
        confirmLabel="吊销"
        cancelLabel="取消"
        pendingLabel="吊销中..."
        onConfirm={revokeKey}
      />
    </PageSection>
  )
}
