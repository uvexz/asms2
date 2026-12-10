import { useState } from 'react'
import { RiCheckLine, RiFileCopyLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { toast } from '#/components/base/toast/toast'

export function CopyButton({
  text,
  label = '复制',
  copiedLabel = '已复制',
  successMessage = '已复制',
  size = 'small',
  variant = 'secondary',
  className,
  disabled,
}: {
  text: string
  label?: string
  copiedLabel?: string
  successMessage?: string
  size?: 'medium' | 'small' | 'xs'
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  className?: string
  disabled?: boolean
}) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast.success(successMessage)
      setTimeout(() => setCopied(false), 1_500)
    } catch {
      toast.error('复制失败,请手动选择')
    }
  }

  return (
    <Button
      size={size}
      variant={variant}
      className={className}
      leadingIcon={copied ? RiCheckLine : RiFileCopyLine}
      onClick={() => void copy()}
      disabled={disabled}
    >
      {copied ? copiedLabel : label}
    </Button>
  )
}
