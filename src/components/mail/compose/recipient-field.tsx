import type { KeyboardEvent, ReactNode } from 'react'
import { Input } from '#/components/base/input/input'
import { Tag, TagGroup } from '#/components/base/tag-group/tag-group'

import {
  addRecipientTokens,
  commitRecipientInput,
  parseRecipientInput,
} from './recipients'
import type { RecipientInput } from './recipients'

/**
 * Gmail 风格的收件人输入：已确认的地址是 chip，正在输入的一段留在输入框。
 * 逗号、分号、换行会把前面的地址变成 chip；回车确认，空输入框按退格删最后一个。
 */
export function RecipientField({
  label,
  placeholder,
  value,
  onChange,
  autoFocus,
  trailing,
}: {
  label: string
  placeholder: string
  value: RecipientInput
  onChange: (next: RecipientInput) => void
  autoFocus?: boolean
  trailing?: ReactNode
}) {
  function commit() {
    if (!value.text) return
    onChange(commitRecipientInput(value))
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      if (!value.text.trim()) return
      event.preventDefault()
      commit()
      return
    }
    if (event.key === 'Backspace' && !value.text && value.tokens.length > 0) {
      event.preventDefault()
      onChange({ ...value, tokens: value.tokens.slice(0, -1) })
    }
  }

  function handleChange(next: string) {
    const parsed = parseRecipientInput(next)
    if (parsed.tokens.length === 0) {
      onChange({ ...value, text: parsed.text })
      return
    }
    onChange({
      tokens: addRecipientTokens(value.tokens, parsed.tokens),
      text: parsed.text,
    })
  }

  const tagItems = value.tokens.map((token) => ({ id: token }))

  return (
    <div className="flex min-h-10 shrink-0 items-start gap-2 border-b border-separator-border px-4 py-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-1.5 gap-y-1">
        {value.tokens.length > 0 ? (
          <TagGroup
            aria-label={label}
            selectionMode="none"
            size="small"
            items={tagItems}
            onRemove={(keys) => {
              onChange({
                ...value,
                tokens: value.tokens.filter((token) => !keys.has(token)),
              })
            }}
            className="w-fit min-w-0 max-w-full"
          >
            {(item) => (
              <Tag key={item.id} id={item.id} textValue={item.id}>
                {item.id}
              </Tag>
            )}
          </TagGroup>
        ) : null}

        <Input
          aria-label={label}
          placeholder={value.tokens.length === 0 ? placeholder : undefined}
          value={value.text}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={commit}
          inputDir="ltr"
          autoCorrect="off"
          autoComplete="off"
          spellCheck="false"
          inputMode="email"
          autoFocus={autoFocus}
          className="w-auto min-w-16 flex-1"
          fieldClassName="h-6 items-center rounded-md bg-transparent p-0 focus-within:ring-border-focus-ring"
          inputClassName="h-6 px-1"
        />
      </div>
      {trailing ? (
        <div className="flex shrink-0 items-center gap-3 pt-0.5">
          {trailing}
        </div>
      ) : null}
    </div>
  )
}
