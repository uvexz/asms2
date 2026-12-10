import type { ReactNode } from 'react'

import { AlertDialog } from '#/components/base/modal/modal'

/** 统一的破坏性操作确认框：标题、说明、确认文案都由调用方给。 */
export function ConfirmDeleteDialog({
  isOpen,
  onOpenChange,
  title,
  description,
  onConfirm,
  confirmLabel = '删除',
  cancelLabel = '取消',
  pendingLabel = '处理中…',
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
  return (
    <AlertDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel}
      pendingLabel={pendingLabel}
      onConfirm={onConfirm}
    />
  )
}
