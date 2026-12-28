import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import {
  RiDeleteBinLine,
  RiPencilLine,
  RiStarLine,
} from '@remixicon/react'

import { useTranslation } from 'react-i18next'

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
  const { t } = useTranslation('admin')
  return (
    <div className="rounded-2xl border border-border-button-default p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 truncate text-body-medium text-text-primary">
            {row.name}
          </span>
          {row.isDefault ? <Chip color="lime">{t('levelsAdmin.defaultBadge')}</Chip> : null}
          <Chip color="gray">
            {t('levelsAdmin.sort', { order: row.sortOrder })}
          </Chip>
          <Chip color="neutral">
            {t('levelsAdmin.users', { count: row.userCount })}
          </Chip>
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
              {t('levelsAdmin.setDefault')}
            </Button>
          )}
          <Button
            size="small"
            variant="ghost"
            leadingIcon={RiPencilLine}
            onClick={onEdit}
            aria-label={t('levelsAdmin.editAria', { name: row.name })}
          >
            {t('levelsAdmin.edit')}
          </Button>
          <Button
            size="small"
            variant="ghost"
            aria-label={t('levelsAdmin.deleteAria', { name: row.name })}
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
        <span>
          {t('levelsAdmin.permanent', { count: row.permanentMailboxLimit })}
        </span>
        <span>
          {t('levelsAdmin.aliasPerHour', { count: row.tempCreatePerHour })}
        </span>
        <span>
          {t('levelsAdmin.agentPerHour', { count: row.agentCreatePerHour })}
        </span>
        <span>
          {t('levelsAdmin.dailySend', { count: row.dailySendLimit })}
        </span>
        <span>
          {t('levelsAdmin.sendPermission', {
            value: row.allowSend
              ? t('levelsAdmin.allowed')
              : t('levelsAdmin.denied'),
          })}
        </span>
        <span>
          {t('levelsAdmin.sendAttach', {
            value: row.allowSendAttachments
              ? t('levelsAdmin.supported')
              : t('levelsAdmin.notSupported'),
          })}
        </span>
        <span>
          {t('levelsAdmin.receiveAttach', {
            value: row.allowAttachments
              ? t('levelsAdmin.supported')
              : t('levelsAdmin.notSupported'),
          })}
        </span>
        <span>
          {t('levelsAdmin.prefixMin', {
            permanent: row.permanentPrefixMin,
            temp: row.tempPrefixMin,
          })}
        </span>
        <span className="sm:col-span-2 lg:col-span-4">
          {t('levelsAdmin.permanentDomains', {
            value: row.permanentDomainIdsCorrupted
              ? t('levelsAdmin.corrupted')
              : row.permanentDomainIds
                ? t('levelsAdmin.limited', {
                    count: row.permanentDomainIds.length,
                  })
                : t('levelsAdmin.unlimited'),
          })}
          {' · '}
          {t('levelsAdmin.aliasDomains', {
            value: row.tempDomainIdsCorrupted
              ? t('levelsAdmin.corrupted')
              : row.tempDomainIds
                ? t('levelsAdmin.limited', { count: row.tempDomainIds.length })
                : t('levelsAdmin.unlimited'),
          })}
          {' · '}
          {t('levelsAdmin.agentDomains', {
            value: row.agentDomainIdsCorrupted
              ? t('levelsAdmin.corrupted')
              : row.agentDomainIds
                ? t('levelsAdmin.limited', { count: row.agentDomainIds.length })
                : t('levelsAdmin.unlimited'),
          })}
        </span>
      </div>
      {row.permanentDomainIdsCorrupted ||
      row.tempDomainIdsCorrupted ||
      row.agentDomainIdsCorrupted ? (
        <p className="mt-2 text-caption-1-regular text-text-error-primary">
          {t('levelsAdmin.corruptedHint')}
        </p>
      ) : null}
      {row.upgradeHint ? (
        <p className="mt-2 text-caption-1-regular text-text-tertiary">
          {t('levelsAdmin.upgradeHint', { hint: row.upgradeHint })}
        </p>
      ) : null}
      {row.autoUpgradeAfterDays && row.autoUpgradeLevelId ? (
        <p className="mt-2 text-caption-1-regular text-text-secondary">
          {t('levelsAdmin.autoUpgrade', {
            days: row.autoUpgradeAfterDays,
            level:
              row.autoUpgradeLevelName ?? t('levelsAdmin.levelDeleted'),
          })}
          {row.autoUpgradeLevelName
            ? null
            : t('levelsAdmin.autoUpgradeMissing')}
        </p>
      ) : null}
    </div>
  )
}

