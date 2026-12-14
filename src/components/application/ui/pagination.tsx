import { useTranslation } from 'react-i18next'

import { Button } from '#/components/base/buttons/button'

/**
 * offset 分页条。原来 users / logs / mailboxes 各写一份，文案和步长容易漂移。
 * `unit` 是“条/位/个”等单位，仅影响展示；不传时用通用「条」。
 */
export function Pagination({
  offset,
  pageSize,
  count,
  hasMore,
  onChange,
  unit,
  total,
  className,
}: {
  offset: number
  pageSize: number
  count: number
  hasMore?: boolean
  onChange: (offset: number) => void
  unit?: string
  /** 总数；传了会在前面显示「共 N 条」 */
  total?: number
  className?: string
}) {
  const { t } = useTranslation()
  const resolvedUnit = unit ?? t('units.items')
  const start = count === 0 ? 0 : offset + 1
  const end = offset + count
  const range = t('pagination.range', {
    start,
    end,
    unit: resolvedUnit,
  })
  return (
    <div
      className={
        className ??
        'mt-4 flex flex-wrap items-center justify-between gap-3'
      }
    >
      <span className="text-caption-1-regular text-text-tertiary">
        {total !== undefined
          ? `${t('pagination.total', { total, unit: resolvedUnit })} · `
          : ''}
        {range}
      </span>
      <div className="flex gap-2">
        <Button
          size="small"
          variant="secondary"
          disabled={offset === 0}
          onClick={() => onChange(Math.max(0, offset - pageSize))}
        >
          {t('pagination.previous')}
        </Button>
        <Button
          size="small"
          variant="secondary"
          disabled={!hasMore}
          onClick={() => onChange(offset + pageSize)}
        >
          {t('pagination.next')}
        </Button>
      </div>
    </div>
  )
}
