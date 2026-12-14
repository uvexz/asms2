import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AlertDialog } from '#/components/base/modal/modal'

/** 统一的破坏性操作确认框：标题、说明、确认文案都由调用方给。 */
export function ConfirmDeleteDialog({
  isOpen,
  onOpenChange,
  title,
  description,
  onConfirm,
  confirmLabel,
  cancelLabel,
  pendingLabel,
}: {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: ReactNode
  onConfirm: () => void | Promise<void>
  confirmLabel?: string
  cancelLabel?: string
  pendingLabel?: string
}) {
  const { t } = useTranslation()
  return (
    <AlertDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      confirmLabel={confirmLabel ?? t('actions.delete')}
      cancelLabel={cancelLabel ?? t('actions.cancel')}
      pendingLabel={pendingLabel ?? t('actions.processing')}
      onConfirm={onConfirm}
    />
  )
}
