import {
  RiArchiveLine,
  RiArrowLeftLine,
  RiCornerUpLeftLine,
  RiDeleteBinLine,
  RiForbidLine,
  RiInboxLine,
  RiMailUnreadLine,
  RiSpam2Line,
  RiStarFill,
  RiStarLine,
} from '@remixicon/react'

import { useTranslation } from 'react-i18next'

import { IconButton } from '#/components/base/buttons/icon-button'

export function ReaderToolbar({
  direction,
  isStarred,
  folder,
  receivedAt,
  updating,
  blocking,
  canReply,
  replyDisabledHint,
  onBack,
  onReply,
  onStar,
  onToggleArchive,
  onToggleSpam,
  onBlock,
  onUnread,
  onTrash,
}: {
  direction: 'inbound' | 'outbound'
  isStarred: boolean
  folder: 'inbox' | 'sent' | 'trash' | 'spam' | 'archive'
  receivedAt: string
  updating: boolean
  blocking: boolean
  canReply: boolean
  replyDisabledHint?: string
  onBack: () => void
  onReply: () => void
  onStar: () => void
  onToggleArchive: () => void
  onToggleSpam: () => void
  onBlock: () => void
  onUnread: () => void
  onTrash: () => void
}) {
  const { t } = useTranslation('mail')
  return (
    <header className="flex h-12 shrink-0 items-center gap-1 border-b border-separator-border px-3">
      <IconButton
        className="md:hidden"
        size="small"
        icon={RiArrowLeftLine}
        aria-label={t('toolbar.back')}
        onClick={onBack}
      />
      {/* 发件箱里的邮件没有「回复」语义：回复会把自己变成收件人 */}
      {direction === 'inbound' ? (
        <IconButton
          size="small"
          icon={RiCornerUpLeftLine}
          aria-label={t('toolbar.reply')}
          tooltip={replyDisabledHint}
          disabled={!canReply}
          onClick={onReply}
        />
      ) : null}
      <IconButton
        size="small"
        icon={isStarred ? RiStarFill : RiStarLine}
        aria-label={isStarred ? t('toolbar.removeStar') : t('toolbar.addStar')}
        disabled={updating}
        onClick={onStar}
      />
      <IconButton
        size="small"
        icon={folder === 'archive' ? RiInboxLine : RiArchiveLine}
        aria-label={
          folder === 'archive'
            ? t('toolbar.moveToInbox')
            : t('toolbar.moveToArchive')
        }
        disabled={updating}
        onClick={onToggleArchive}
      />
      <IconButton
        size="small"
        icon={folder === 'spam' ? RiInboxLine : RiSpam2Line}
        aria-label={
          folder === 'spam' ? t('toolbar.moveToInbox') : t('toolbar.markSpam')
        }
        disabled={updating}
        onClick={onToggleSpam}
      />
      {/* 发件箱里的邮件没有可拉黑的发件人：from 是自己的邮箱 */}
      {direction === 'inbound' ? (
        <IconButton
          size="small"
          icon={RiForbidLine}
          aria-label={t('toolbar.blockSender')}
          tooltip={t('toolbar.blockTitle')}
          disabled={blocking}
          onClick={onBlock}
        />
      ) : null}
      <IconButton
        size="small"
        icon={RiMailUnreadLine}
        aria-label={t('toolbar.markUnread')}
        disabled={updating}
        onClick={onUnread}
      />
      <IconButton
        size="small"
        icon={RiDeleteBinLine}
        aria-label={t('toolbar.moveToTrash')}
        disabled={updating}
        onClick={onTrash}
      />
      <div className="flex-1" />
      <span className="hidden text-caption-1-regular text-text-tertiary md:block">
        {receivedAt}
      </span>
    </header>
  )
}
