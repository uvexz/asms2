import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import {
  RiDeleteBinLine,
  RiPencilLine,
  RiStarLine,
} from '@remixicon/react'

import type { LevelRow } from './level-form'

export function LevelCard({
  row,
  busy,
  onEdit,
  onDelete,
  onSetDefault,
}: {
  row: LevelRow
  busy: boolean
  onEdit: () => void
  onDelete: () => void
  onSetDefault: () => void
}) {
  return (
    <div className="rounded-2xl border border-border-button-default p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 truncate text-body-medium text-text-primary">
            {row.name}
          </span>
          {row.isDefault ? <Chip color="lime">注册默认</Chip> : null}
          <Chip color="gray">排序 {row.sortOrder}</Chip>
          <Chip color="neutral">{row.userCount} 个用户</Chip>
        </div>
        <div className="flex items-center gap-1">
          {row.isDefault ? null : (
            <Button
              size="small"
              variant="secondary"
              leadingIcon={RiStarLine}
              onClick={onSetDefault}
              disabled={busy}
            >
              设为默认
            </Button>
          )}
          <Button
            size="small"
            variant="ghost"
            leadingIcon={RiPencilLine}
            onClick={onEdit}
            aria-label={`编辑等级 ${row.name}`}
          >
            编辑
          </Button>
          <Button
            size="small"
            variant="ghost"
            aria-label={`删除等级 ${row.name}`}
            onClick={onDelete}
            disabled={row.isDefault}
          >
            <RiDeleteBinLine className="size-4" aria-hidden />
          </Button>
        </div>
      </div>

      {row.description ? (
        <p className="mt-1 text-caption-1-regular text-text-tertiary">
          {row.description}
        </p>
      ) : null}

      <div className="mt-3 grid gap-2 text-caption-1-regular text-text-secondary sm:grid-cols-2 lg:grid-cols-4">
        <span>长期邮箱：{row.permanentMailboxLimit} 个</span>
        <span>临时邮箱：{row.tempCreatePerHour} 个/小时</span>
        <span>每日发件：{row.dailySendLimit} 封</span>
        <span>接收附件：{row.allowAttachments ? '支持' : '不支持'}</span>
        <span>
          前缀长度：长期 {row.permanentPrefixMin}–{row.prefixMax} 位 / 临时{' '}
          {row.tempPrefixMin}–{row.prefixMax} 位
        </span>
        <span>
          新账号发信冷却：
          {row.newAccountSendCooldownHours > 0
            ? `${row.newAccountSendCooldownHours} 小时`
            : '不限'}
        </span>
        <span className="sm:col-span-2 lg:col-span-4">
          长期域名：
          {row.permanentDomainIdsCorrupted
            ? '数据损坏（当前拒绝全部域名）'
            : row.permanentDomainIds
              ? `限 ${row.permanentDomainIds.length} 个`
              : '不限'}
          {' · '}临时域名：
          {row.tempDomainIdsCorrupted
            ? '数据损坏（当前拒绝全部域名）'
            : row.tempDomainIds
              ? `限 ${row.tempDomainIds.length} 个`
              : '不限'}
        </span>
      </div>
      {row.permanentDomainIdsCorrupted || row.tempDomainIdsCorrupted ? (
        <p className="mt-2 text-caption-1-regular text-text-error-primary">
          域名白名单数据已损坏，当前按「不可用任何域名」执行。请编辑等级重新选择域名后保存。
        </p>
      ) : null}
      {row.upgradeHint ? (
        <p className="mt-2 text-caption-1-regular text-text-tertiary">
          升级提示：{row.upgradeHint}
        </p>
      ) : null}
      {row.autoUpgradeAfterDays && row.autoUpgradeLevelId ? (
        <p className="mt-2 text-caption-1-regular text-text-secondary">
          自动升级：停留 {row.autoUpgradeAfterDays} 天后升到「
          {row.autoUpgradeLevelName ?? '（等级已删除）'}」
          {row.autoUpgradeLevelName ? null : '（目标已不存在，不会执行）'}
        </p>
      ) : null}
    </div>
  )
}

