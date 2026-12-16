import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType, KeyboardEvent, ReactNode } from 'react'
import {
  RiBold,
  RiCodeLine,
  RiDoubleQuotesL,
  RiItalic,
  RiLinkM,
  RiListOrdered,
  RiListUnordered,
  RiQuestionLine,
  RiSeparator,
  RiStrikethrough,
  RiTerminalBoxLine,
} from '@remixicon/react'
import { useTranslation } from 'react-i18next'

import { TextareaBase } from '#/components/base/textarea/textarea'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'
import { buildSrcDoc } from '#/lib/email-document'
import { MAX_MARKDOWN_CHARS, renderComposeBody } from '#/lib/markdown'
import type { TranslationKey } from '#/i18n/types'

import type { ComposeBodyMode } from './compose-types'
import { ComposeIconButton } from './compose-icon-button'

/**
 * 写信正文区。输入区贴着窗口底部工具栏，不抢视觉；
 * 格式工具栏由父级按需展开，预览与发送共用 renderComposeBody。
 *
 * 工具栏作用在 textarea 选区上，快捷键：
 *   ⌘/Ctrl+B 加粗、I 斜体、K 链接、E 行内代码、Enter 续写列表、
 *   ⌘/Ctrl+] / [ 缩进与反缩进。Tab 始终留给键盘焦点移动。
 */

const LIST_MARKER = /^(\s*)([-*+]|\d+[.)]|>)(\s+)(\[[ xX]\]\s+)?/
const BULLET_PREFIX = /^(\s*)[-*+]\s+/
const ORDERED_PREFIX = /^(\s*)\d+[.)]\s+/
const QUOTE_PREFIX = /^(\s*)>\s?/

const HELP_ITEMS: Array<[string, TranslationKey<'mail'>]> = [
  ['**bold**', 'compose.body.bold'],
  ['*italic*', 'compose.body.italic'],
  ['~~strike~~', 'compose.body.strike'],
  ['`code`', 'compose.body.inlineCode'],
  ['[text](https://…)', 'compose.body.insertLink'],
  ['- item', 'compose.body.unorderedList'],
  ['1. item', 'compose.body.orderedList'],
  ['> quote', 'compose.body.quote'],
  ['# heading', 'compose.body.heading'],
  ['---', 'compose.body.divider'],
]

interface EditResult {
  next: string
  start: number
  end: number
}

function wrapSelection(
  value: string,
  start: number,
  end: number,
  open: string,
  close: string,
): EditResult {
  const selected = value.slice(start, end)
  const before = value.slice(Math.max(0, start - open.length), start)
  const after = value.slice(end, end + close.length)

  // 外面已经包了这对标记 → 取消
  if (before === open && after === close) {
    return {
      next:
        value.slice(0, start - open.length) +
        selected +
        value.slice(end + close.length),
      start: start - open.length,
      end: end - open.length,
    }
  }

  // 选中的内容自带这对标记 → 取消
  if (
    selected.length >= open.length + close.length &&
    selected.startsWith(open) &&
    selected.endsWith(close)
  ) {
    const inner = selected.slice(open.length, selected.length - close.length)
    return {
      next: value.slice(0, start) + inner + value.slice(end),
      start,
      end: start + inner.length,
    }
  }

  const bodyStart = start + open.length
  return {
    next: value.slice(0, start) + open + selected + close + value.slice(end),
    start: bodyStart,
    end: bodyStart + selected.length,
  }
}

/** 对选中的每一行套同一个变换；返回的选区覆盖被改写的整段。 */
function applyLineEdit(
  value: string,
  start: number,
  end: number,
  edit: (line: string) => string,
): EditResult {
  const blockStart = value.lastIndexOf('\n', start - 1) + 1
  // 选区刚好停在行首时，不要把下一行算进来
  const searchFrom = end > start && value[end - 1] === '\n' ? end - 1 : end
  const trailing = value.indexOf('\n', searchFrom)
  const blockEnd = trailing === -1 ? value.length : trailing
  const nextBlock = value
    .slice(blockStart, blockEnd)
    .split('\n')
    .map(edit)
    .join('\n')
  return {
    next: value.slice(0, blockStart) + nextBlock + value.slice(blockEnd),
    start: blockStart,
    end: blockStart + nextBlock.length,
  }
}

export function ComposeBodyField({
  mode,
  view,
  showFormatting,
  value,
  onChange,
  autoFocus,
  attachmentsSlot,
}: {
  mode: ComposeBodyMode
  view: 'write' | 'preview'
  showFormatting: boolean
  value: string
  onChange: (next: string) => void
  autoFocus?: boolean
  /** 附件条渲染在正文下方、格式工具栏上方，与 Gmail 的底栏顺序一致。 */
  attachmentsSlot?: ReactNode
}) {
  const { t } = useTranslation('mail')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const pendingSelection = useRef<{ start: number; end: number } | null>(null)
  const [showHelp, setShowHelp] = useState(false)
  const fade = useScrollFade()

  const isPreview = mode === 'markdown' && view === 'preview'
  const preview = useMemo(
    () =>
      mode === 'markdown' && view === 'preview'
        ? renderComposeBody(value).html
        : '',
    [mode, value, view],
  )
  const srcDoc = useMemo(() => buildSrcDoc(preview, true), [preview])

  useEffect(() => {
    fade.reset()
  }, [mode, view, fade.reset])

  useEffect(() => {
    if (!showFormatting) setShowHelp(false)
  }, [showFormatting])

  // React 提交完新的 value 之后再恢复选区，否则 setSelectionRange 会被覆盖
  useLayoutEffect(() => {
    const target = pendingSelection.current
    if (!target) return
    pendingSelection.current = null
    const element = textareaRef.current
    if (!element) return
    element.focus()
    element.setSelectionRange(target.start, target.end)
  }, [value])

  function selection(): { start: number; end: number } {
    const element = textareaRef.current
    if (!element) return { start: value.length, end: value.length }
    return { start: element.selectionStart, end: element.selectionEnd }
  }

  function apply(result: EditResult) {
    if (result.next === value) {
      // 空操作（例如在空行上点列表）不会触发重渲染，就地恢复焦点
      const element = textareaRef.current
      element?.focus()
      element?.setSelectionRange(result.start, result.end)
      return
    }
    onChange(result.next)
    pendingSelection.current = { start: result.start, end: result.end }
  }

  function wrap(open: string, close = open) {
    const { start, end } = selection()
    apply(wrapSelection(value, start, end, open, close))
  }

  function toggleLinePrefix(prefix: string, pattern: RegExp) {
    const { start, end } = selection()
    apply(
      applyLineEdit(value, start, end, (line) => {
        // 已有标记的行去掉标记（保留缩进），否则加上
        if (pattern.test(line)) return line.replace(pattern, '$1')
        if (!line.trim()) return line
        return `${prefix}${line}`
      }),
    )
  }

  function insertLink() {
    const { start, end } = selection()
    const label = value.slice(start, end) || t('compose.body.linkText')
    const snippet = `[${label}](https://)`
    const urlStart = start + label.length + 3
    apply({
      next: value.slice(0, start) + snippet + value.slice(end),
      start: urlStart,
      end: urlStart + 'https://'.length,
    })
  }

  function insertCodeBlock() {
    const { start, end } = selection()
    const selected = value.slice(start, end) || t('compose.body.codeText')
    const head = `${start > 0 && value[start - 1] !== '\n' ? '\n' : ''}\`\`\`\n`
    const tail = `\n\`\`\`${end < value.length && value[end] !== '\n' ? '\n' : ''}`
    const bodyStart = start + head.length
    apply({
      next: value.slice(0, start) + head + selected + tail + value.slice(end),
      start: bodyStart,
      end: bodyStart + selected.length,
    })
  }

  function insertRule() {
    const { start, end } = selection()
    const needsLeading = start > 0 && value[start - 1] !== '\n'
    const needsTrailing = end < value.length && value[end] !== '\n'
    const snippet = `${needsLeading ? '\n' : ''}---\n${needsTrailing ? '\n' : ''}`
    const caret = start + snippet.length
    apply({
      next: value.slice(0, start) + snippet + value.slice(end),
      start: caret,
      end: caret,
    })
  }

  /** Enter 在列表/引用里续写标记；空条目再回车等于结束这段列表。 */
  function continueList(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    const element = event.currentTarget
    if (element.selectionStart !== element.selectionEnd) return false
    const caret = element.selectionStart
    const lineStart = value.lastIndexOf('\n', caret - 1) + 1
    const line = value.slice(lineStart, caret)
    const match = LIST_MARKER.exec(line)
    if (!match) return false

    const [whole, indent, marker, space, task = ''] = match
    event.preventDefault()

    if (!line.slice(whole.length).trim()) {
      // 空条目：去掉标记，结束这段列表
      onChange(
        value.slice(0, lineStart) + value.slice(lineStart + whole.length),
      )
      pendingSelection.current = { start: lineStart, end: lineStart }
      return true
    }

    let nextMarker = marker
    if (/^\d+[.)]$/.test(marker)) {
      const number = Number.parseInt(marker, 10) + 1
      nextMarker = `${number}${marker.endsWith(')') ? ')' : '.'}`
    }
    const insert = `\n${indent}${nextMarker}${space}${task}`
    const caretAfter = caret + insert.length
    onChange(value.slice(0, caret) + insert + value.slice(caret))
    pendingSelection.current = { start: caretAfter, end: caretAfter }
    return true
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // 中文输入法组合期间不抢按键
    if (event.nativeEvent.isComposing) return
    const mod = event.metaKey || event.ctrlKey

    if (mod && !event.shiftKey && !event.altKey) {
      const key = event.key.toLowerCase()
      if (key === 'b') {
        event.preventDefault()
        wrap('**')
        return
      }
      if (key === 'i') {
        event.preventDefault()
        wrap('*')
        return
      }
      if (key === 'k') {
        event.preventDefault()
        insertLink()
        return
      }
      if (key === 'e') {
        event.preventDefault()
        wrap('`')
        return
      }
    }

    if (event.key === 'Enter' && !mod && !event.shiftKey && !event.altKey) {
      if (continueList(event)) return
    }

    // Tab 必须留给键盘焦点移动：截获 Tab 会让用户永远离不开正文编辑器。
    // 缩进改用 Cmd/Ctrl + ] / [。
    if (mod && (event.key === ']' || event.key === '[')) {
      event.preventDefault()
      const { start, end } = selection()
      if (event.key === '[') {
        apply(
          applyLineEdit(value, start, end, (line) =>
            line.startsWith('  ') ? line.slice(2) : line.replace(/^\t/, ''),
          ),
        )
        return
      }
      apply({
        next: value.slice(0, start) + '  ' + value.slice(end),
        start: end + 2,
        end: end + 2,
      })
    }
  }

  const marksDisabled = view === 'preview'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        {isPreview ? (
          <iframe
            title={t('compose.body.previewTitle')}
            // 与阅读页同一套沙箱：不给 allow-scripts，预览内容无法执行脚本
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
            // 邮件画布固定白底，与 srcDoc 一致；暗色模式也不翻转底色
            className="h-full w-full bg-white"
          />
        ) : (
          <div className="relative h-full min-h-0">
            <TextareaBase
              ref={textareaRef}
              aria-label={t('compose.body.aria')}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={mode === 'markdown' ? handleKeyDown : undefined}
              onScroll={fade.onScroll}
              rows={1}
              resize="none"
              maxLength={MAX_MARKDOWN_CHARS}
              autoFocus={autoFocus}
              fieldClassName="h-full min-h-0 flex-1 items-stretch rounded-none bg-background-primary-default p-0 focus-within:ring-border-focus-ring"
              className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
            />
            <ScrollFade progress={fade.progress} />
          </div>
        )}
      </div>

      {attachmentsSlot}

      {mode === 'markdown' && showFormatting ? (
        <div className="shrink-0 border-t border-separator-border bg-background-secondary-default">
          <div
            className="flex flex-wrap items-center gap-1 px-3 py-1.5"
            // 按下工具栏按钮时不抢走 textarea 的焦点，否则选区与滚动位置会丢
            onMouseDown={(event) => {
              if ((event.target as HTMLElement).closest('button')) {
                event.preventDefault()
              }
            }}
          >
            <ToolbarButton
              icon={RiBold}
              label={t('compose.body.bold')}
              hint={t('compose.body.boldHint')}
              onClick={() => wrap('**')}
              disabled={marksDisabled}
            />
            <ToolbarButton
              icon={RiItalic}
              label={t('compose.body.italic')}
              hint={t('compose.body.italicHint')}
              onClick={() => wrap('*')}
              disabled={marksDisabled}
            />
            <ToolbarButton
              icon={RiStrikethrough}
              label={t('compose.body.strike')}
              hint={t('compose.body.strikeHint')}
              onClick={() => wrap('~~')}
              disabled={marksDisabled}
            />
            <ToolbarButton
              icon={RiCodeLine}
              label={t('compose.body.inlineCode')}
              hint={t('compose.body.inlineCodeHint')}
              onClick={() => wrap('`')}
              disabled={marksDisabled}
            />
            <span className="mx-1 h-4 w-px bg-separator-border" aria-hidden />
            <ToolbarButton
              icon={RiLinkM}
              label={t('compose.body.insertLink')}
              hint={t('compose.body.insertLinkHint')}
              onClick={insertLink}
              disabled={marksDisabled}
            />
            <ToolbarButton
              icon={RiListUnordered}
              label={t('compose.body.unorderedList')}
              hint={t('compose.body.unorderedListHint')}
              onClick={() => toggleLinePrefix('- ', BULLET_PREFIX)}
              disabled={marksDisabled}
            />
            <ToolbarButton
              icon={RiListOrdered}
              label={t('compose.body.orderedList')}
              hint={t('compose.body.orderedListHint')}
              onClick={() => toggleLinePrefix('1. ', ORDERED_PREFIX)}
              disabled={marksDisabled}
            />
            <ToolbarButton
              icon={RiDoubleQuotesL}
              label={t('compose.body.quote')}
              hint={t('compose.body.quoteHint')}
              onClick={() => toggleLinePrefix('> ', QUOTE_PREFIX)}
              disabled={marksDisabled}
            />
            <ToolbarButton
              icon={RiTerminalBoxLine}
              label={t('compose.body.codeBlock')}
              hint={t('compose.body.codeBlockHint')}
              onClick={insertCodeBlock}
              disabled={marksDisabled}
            />
            <ToolbarButton
              icon={RiSeparator}
              label={t('compose.body.divider')}
              hint={t('compose.body.dividerHint')}
              onClick={insertRule}
              disabled={marksDisabled}
            />

            <div className="ms-auto flex items-center gap-1">
              <ToolbarButton
                icon={RiQuestionLine}
                label={t('compose.body.markdownSyntax')}
                hint={t('compose.body.markdownSyntaxHint')}
                onClick={() => setShowHelp((current) => !current)}
                pressed={showHelp}
              />
            </div>
          </div>

          {showHelp ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-separator-border px-3 py-2 sm:grid-cols-3">
              {HELP_ITEMS.map(([syntax, meaning]) => (
                <p
                  key={syntax}
                  className="flex items-baseline gap-2 text-caption-1-regular text-text-secondary"
                >
                  <code className="shrink-0 rounded-sm bg-background-primary-default px-1 font-mono text-caption-1-regular text-text-primary">
                    {syntax}
                  </code>
                  <span className="truncate">{t(meaning)}</span>
                </p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function ToolbarButton({
  icon,
  label,
  hint,
  onClick,
  disabled,
  pressed,
}: {
  icon: ComponentType<{ className?: string }>
  label: string
  hint: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean
}) {
  return (
    <ComposeIconButton
      icon={icon}
      label={label}
      aria-pressed={pressed}
      tooltip={hint}
      onClick={onClick}
      disabled={disabled}
      className={
        pressed
          ? 'bg-background-tertiary-default text-foreground-icon-primary'
          : undefined
      }
    />
  )
}
