import { Checkbox } from '#/components/base/checkbox/checkbox'

export function DomainPicker({
  options,
  selected,
  onToggle,
}: {
  options: { id: string; hostname: string }[]
  selected: string[]
  onToggle: (id: string) => void
}) {
  if (options.length === 0) {
    return (
      <p className="text-caption-1-regular text-text-tertiary">
        暂无可选域名（请先在域名管理中添加）。
      </p>
    )
  }
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2 rounded-xl border border-border-button-default p-3">
      {options.map((option) => (
        <Checkbox
          key={option.id}
          isSelected={selected.includes(option.id)}
          onChange={() => onToggle(option.id)}
          size="sm"
        >
          {option.hostname}
        </Checkbox>
      ))}
    </div>
  )
}
