import { Button } from '#/components/base/buttons/button'

/**
 * offset 分页条。原来 users / logs / mailboxes 各写一份，文案和步长容易漂移。
 * `unit` 是“条/位/个”等单位，仅影响展示。
 */
export function Pagination({
  offset,
  pageSize,
  count,
  hasMore,
  onChange,
  unit = '条',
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
  return (
    <div
      className={
        className ??
        'mt-4 flex flex-wrap items-center justify-between gap-3'
      }
    >
      <span className="text-caption-1-regular text-text-tertiary">
        {total !== undefined ? `共 ${total} ${unit} · ` : ''}第{' '}
        {count === 0 ? 0 : offset + 1}–{offset + count} {unit}
      </span>
      <div className="flex gap-2">
        <Button
          size="small"
          variant="secondary"
          disabled={offset === 0}
          onClick={() => onChange(Math.max(0, offset - pageSize))}
        >
          上一页
        </Button>
        <Button
          size="small"
          variant="secondary"
          disabled={!hasMore}
          onClick={() => onChange(offset + pageSize)}
        >
          下一页
        </Button>
      </div>
    </div>
  )
}
