import { useState } from 'react'
import { RiCheckLine, RiFileCopyLine } from '@remixicon/react'
import { useTranslation } from 'react-i18next'

import { Button } from '#/components/base/buttons/button'
import { toast } from '#/components/base/toast/toast'

export function CopyButton({
  text,
  label,
  copiedLabel,
  successMessage,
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
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast.success(successMessage ?? t('actions.copied'))
      setTimeout(() => setCopied(false), 1_500)
    } catch {
      toast.error(t('actions.copyFailed'))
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
      {copied ? (copiedLabel ?? t('actions.copied')) : (label ?? t('actions.copy'))}
    </Button>
  )
}
