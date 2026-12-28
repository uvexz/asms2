import { useTranslation } from 'react-i18next'
import {
  RiCheckLine,
  RiMailLine,
  RiSettings3Line,
  RiTimeLine,
} from '@remixicon/react'

import { Counter } from '#/components/base/badges/counter'
import { LinkButton } from '#/components/base/buttons/link-button'
import {
  CommandPalette,
  CommandPaletteItem,
  CommandPaletteSection,
} from '#/components/base/command-palette/command-palette'
import { Spinner } from '#/components/base/spinner/spinner'
import { ErrorState } from '#/components/application/errors/error-state'
import { remainingLabel } from '#/lib/api'
import { cx } from '#/utils/cx'
import type { MailboxView } from '#/server/mail/mailbox'

interface MailboxPaletteProps {
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  mailboxes: MailboxView[]
  selectedId?: string
  loading: boolean
  error: unknown
  onRetry: () => void
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  onSelect: (mailbox: MailboxView) => void
  onManage: () => void
}

/**
 * 侧栏「搜索邮箱」入口：复用 BoardUI 命令面板列出所有邮箱。
 * 这里关闭组件自带的 ⌘K 快捷键，避免和全局命令面板抢同一个按键。
 */
export function MailboxPalette({
  isOpen,
  onOpenChange,
  mailboxes,
  selectedId,
  loading,
  error,
  onRetry,
  hasMore,
  loadingMore,
  onLoadMore,
  onSelect,
  onManage,
}: MailboxPaletteProps) {
  const { t, i18n } = useTranslation(['mail', 'common'])
  const permanent = mailboxes.filter((item) => item.kind === 'permanent')
  const temp = mailboxes.filter((item) => item.kind === 'temp')
  const agent = mailboxes.filter((item) => item.kind === 'agent')

  const emptyState =
    loading && mailboxes.length === 0 ? (
      <span className="flex items-center gap-2">
        <Spinner className="size-4" />
        {t('common:commandPalette.loadingMailboxes')}
      </span>
    ) : error && mailboxes.length === 0 ? (
      <ErrorState compact error={error} onRetry={onRetry} />
    ) : mailboxes.length === 0 ? (
      t('noMailboxes')
    ) : (
      t('noMatchingMailbox')
    )

  function renderItem(item: MailboxView) {
    const expired = item.status === 'expired'
    const isSelected = item.id === selectedId
    const statusLabel =
      item.kind !== 'temp'
        ? undefined
        : item.retained
          ? t('retained')
          : expired
            ? t('expired')
            : remainingLabel(item.expiresAt, i18n.language)
    const kindLabel =
      item.kind === 'temp'
        ? t('temp')
        : item.kind === 'agent'
          ? t('agent')
          : t('permanent')

    return (
      <CommandPaletteItem
        key={item.id}
        id={item.id}
        icon={RiMailLine}
        textValue={`${item.address} ${kindLabel} ${statusLabel ?? ''}`}
        description={
          <span className="flex items-center gap-2">
            {isSelected ? (
              <span className="flex items-center text-accent-600">
                <RiCheckLine className="size-4" aria-hidden />
                <span className="sr-only">{t('currentMailbox')}</span>
              </span>
            ) : null}
            {statusLabel ? (
              <span className="flex items-center gap-1">
                {item.retained ? (
                  <RiCheckLine className="size-3 text-accent-600" aria-hidden />
                ) : (
                  <RiTimeLine className="size-3" aria-hidden />
                )}
                {statusLabel}
              </span>
            ) : null}
            {item.unreadCount > 0 ? (
              <Counter color="neutral">{item.unreadCount}</Counter>
            ) : null}
          </span>
        }
      >
        <span
          dir="ltr"
          className={cx(
            'min-w-0 truncate',
            expired && 'text-text-tertiary line-through',
          )}
        >
          {item.address}
        </span>
      </CommandPaletteItem>
    )
  }

  return (
    <CommandPalette
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      shortcut={false}
      aria-label={t('selectMailbox')}
      placeholder={t('searchMailbox')}
      emptyState={emptyState}
      onAction={(key) => {
        const mailbox = mailboxes.find((item) => item.id === String(key))
        if (mailbox) onSelect(mailbox)
      }}
      footer={
        <>
          <span>{t('common:commandPalette.footer')}</span>
          <span className="flex items-center gap-2">
            <LinkButton
              size="small"
              variant="secondary"
              leadingIcon={RiSettings3Line}
              onClick={() => {
                onOpenChange(false)
                onManage()
              }}
            >
              {t('manageMailboxes')}
            </LinkButton>
            {hasMore ? (
              <LinkButton
                size="small"
                variant="secondary"
                disabled={loadingMore}
                onClick={onLoadMore}
              >
                {loadingMore ? t('loadingMore') : t('loadMoreMailboxes')}
              </LinkButton>
            ) : null}
          </span>
        </>
      }
    >
      {permanent.length > 0 ? (
        <CommandPaletteSection title={t('permanent')}>
          {permanent.map(renderItem)}
        </CommandPaletteSection>
      ) : null}
      {temp.length > 0 ? (
        <CommandPaletteSection title={t('temp')}>
          {temp.map(renderItem)}
        </CommandPaletteSection>
      ) : null}
      {agent.length > 0 ? (
        <CommandPaletteSection title={t('agent')}>
          {agent.map(renderItem)}
        </CommandPaletteSection>
      ) : null}
    </CommandPalette>
  )
}
