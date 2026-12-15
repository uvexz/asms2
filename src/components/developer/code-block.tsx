import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RiCheckLine, RiFileCopyLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { toast } from '#/components/base/toast/toast'
import { cx } from '#/utils/cx'

/**
 * 文档里的代码块:带复制按钮。
 * 内容和语言标签都是 LTR,外层不参与中文段落的方向排版。
 */
export function CodeBlock({
  code,
  label = 'shell',
  className,
}: {
  code: string
  label?: string
  className?: string
}) {
  const { t } = useTranslation('developer')
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  async function copy() {
    try {
      await navigator.clipboard.writeText(code.trim())
      setCopied(true)
      toast.success(t('codeBlock.copied'))
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1600)
    } catch {
      toast.error(t('codeBlock.copyFailed'))
    }
  }

  return (
    <div
      className={cx(
        'overflow-hidden rounded-xl border border-border-button-default bg-background-secondary-default',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-separator-border bg-background-tertiary-default px-3 py-1">
        <span
          className="font-mono text-caption-1-regular text-text-tertiary"
          dir="ltr"
        >
          {label}
        </span>
        <Button
          size="xs"
          variant="ghost"
          leadingIcon={copied ? RiCheckLine : RiFileCopyLine}
          onClick={() => void copy()}
        >
          {copied ? t('codeBlock.copied') : t('codeBlock.copy')}
        </Button>
      </div>
      <pre className="overflow-x-auto p-3 text-caption-1-regular">
        <code dir="ltr" className="font-mono whitespace-pre text-text-primary">
          {code.trim()}
        </code>
      </pre>
    </div>
  )
}
