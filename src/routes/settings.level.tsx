import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RiKey2Line } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { KeyValue, PageSection } from '#/components/application/ui/page-section'
import { formatDateTime, quotaQuery } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { redeemUpgradeCodeFn } from '#/server/fns/upgrade-code'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/settings/level')({
  head: pageHead('用户等级 · 个人设置'),
  component: LevelPage,
})

function LevelPage() {
  const { session } = Route.useRouteContext()
  const quota = useQuery(quotaQuery)

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">用户等级</h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          查看当前等级与配额占用情况，可用管理员发放的升级码自助升级
        </p>
      </div>

      <PageSection title="配额与等级">
        {quota.isError ? (
          <ErrorState
            compact
            error={quota.error}
            onRetry={() => void quota.refetch()}
            className="py-4"
          />
        ) : (
          <div className="flex flex-col gap-1">
            {quota.data?.level ? (
              <div className="mb-2 rounded-xl border border-border-button-default bg-background-secondary-default px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body-medium text-text-primary">
                    {quota.data.level.name}
                  </span>
                  <Chip color="purple">当前等级</Chip>
                </div>
                {quota.data.level.description ? (
                  <p className="mt-1 text-caption-1-regular text-text-tertiary">
                    {quota.data.level.description}
                  </p>
                ) : null}
              </div>
            ) : null}
            <KeyValue
              label="主邮箱"
              value={
                quota.data
                  ? `${quota.data.mailboxUsed} / ${quota.data.mailboxLimit}`
                  : '—'
              }
            />
            <KeyValue
              label="别名邮箱（每小时）"
              value={
                quota.data
                  ? `${quota.data.tempUsed} / ${quota.data.tempCreatePerHour}`
                  : '—'
              }
            />
            <KeyValue
              label="今日发件"
              value={
                quota.data
                  ? `${quota.data.sent} / ${quota.data.limit}（剩余 ${quota.data.remaining}）`
                  : '—'
              }
            />
            <KeyValue
              label="前缀长度"
              value={
                quota.data
                  ? `主邮箱至少 ${quota.data.permanentPrefixMin} 位 / 别名邮箱至少 ${quota.data.tempPrefixMin} 位（最长 32 位）`
                  : '—'
              }
            />
            <KeyValue
              label="发件权限"
              value={
                quota.data ? (quota.data.allowSend ? '允许' : '禁止') : '—'
              }
            />
            <KeyValue
              label="发送附件"
              value={
                quota.data
                  ? quota.data.allowSendAttachments
                    ? '支持'
                    : '不支持'
                  : '—'
              }
            />
            <KeyValue
              label="接收附件"
              value={
                quota.data
                  ? quota.data.allowAttachments
                    ? '支持'
                    : '不支持'
                  : '—'
              }
            />
            {quota.data?.autoUpgrade ? (
              <KeyValue
                label="自动升级"
                value={`${formatDateTime(quota.data.autoUpgrade.at)} 升到「${quota.data.autoUpgrade.targetName}」`}
              />
            ) : null}
            <KeyValue
              label="角色"
              value={session?.role === 'admin' ? '管理员' : '普通用户'}
            />
          </div>
        )}

        {quota.data && quota.data.upgradePaths.length > 0 ? (
          <div className="mt-4 flex flex-col gap-2 border-t border-separator-border pt-4">
            <span className="text-caption-1-semibold text-text-secondary">
              可升级等级
            </span>
            {quota.data.upgradePaths.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-dashed border-border-button-default px-3 py-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body-medium text-text-primary">
                    {item.name}
                  </span>
                  {item.upgradeHint ? (
                    <Chip color="cyan">{item.upgradeHint}</Chip>
                  ) : null}
                </div>
                {item.description ? (
                  <p className="mt-1 text-caption-1-regular text-text-tertiary">
                    {item.description}
                  </p>
                ) : null}
                <div className="mt-2 flex flex-col gap-1 border-t border-separator-border pt-2">
                  <span className="text-caption-1-semibold text-text-tertiary">
                    升级后可得
                  </span>
                  {item.benefits.length > 0 ? (
                    <ul className="flex list-disc flex-col gap-0.5 ps-4 text-caption-1-regular text-text-secondary marker:text-text-placeholder">
                      {item.benefits.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : item.caveats.length === 0 ? (
                    <p className="text-caption-1-regular text-text-tertiary">
                      与当前等级能力相同
                    </p>
                  ) : null}
                  {item.caveats.length > 0 ? (
                    <p className="text-caption-1-regular text-text-tertiary">
                      {`注意：${item.caveats.join('；')}`}
                    </p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </PageSection>

      <UpgradeCodeSection />
    </div>
  )
}

/* ------------------------------------------------------------- 升级码 ui */

function UpgradeCodeSection() {
  const queryClient = useQueryClient()
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function redeem() {
    const value = code.trim()
    if (!value || submitting) return
    setSubmitting(true)
    try {
      const result = await redeemUpgradeCodeFn({ data: { code: value } })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }
      toast.success(`已升级到「${result.data.levelName}」`)
      setCode('')
      // 等级变化会影响额度、域名白名单与附件权限，配额缓存必须重取
      await queryClient.invalidateQueries({ queryKey: queryKeys.quota })
    } catch {
      toast.error('兑换失败，请检查网络后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <PageSection
      title="升级码"
      description="填入管理员发放的升级码即可升到对应等级；每个升级码每人只能使用一次，且只能升到比当前更高的等级"
    >
      <div className="flex max-w-md flex-wrap items-end gap-3">
        <Input
          label="升级码"
          value={code}
          onChange={setCode}
          placeholder="ABCD-EFGH-IJKL-MNOP"
          autoCorrect="off"
          spellCheck="false"
          className="min-w-56"
        />
        <Button
          leadingIcon={RiKey2Line}
          onClick={() => void redeem()}
          disabled={submitting || !code.trim()}
        >
          {submitting ? '兑换中…' : '兑换'}
        </Button>
      </div>
    </PageSection>
  )
}
