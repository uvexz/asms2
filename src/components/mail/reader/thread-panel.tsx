import { useTranslation } from 'react-i18next'

import { cx } from '#/utils/cx'

export interface ThreadPanelItem {
  id: string
  direction: 'inbound' | 'outbound'
  fromName: string | null
  fromAddress: string
  snippet: string | null
  isRead: boolean
  receivedAt: number
}

export function ThreadPanel({
  total,
  items,
  activeId,
  onOpen,
}: {
  total: number
  items: ThreadPanelItem[]
  activeId: string
  onOpen: (id: string) => void
}) {
  const { t, i18n } = useTranslation('mail')
  if (total <= 1) return null

  return (
    <div className="flex flex-col gap-1 rounded-xl border border-separator-border p-2">
      <p className="px-2 text-caption-1-regular text-text-tertiary">
        {t('reader.threadTotal', { total })}
        {total > items.length
          ? t('reader.threadShowing', { count: items.length })
          : ''}
      </p>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          disabled={item.id === activeId}
          aria-current={item.id === activeId ? 'true' : undefined}
          onClick={() => onOpen(item.id)}
          className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-start text-caption-1-regular hover:bg-background-tertiary-default disabled:bg-background-tertiary-default"
        >
          <span
            className={cx(
              'shrink-0',
              item.isRead ? 'text-text-secondary' : 'text-text-primary',
            )}
          >
            {item.direction === 'outbound'
              ? t('reader.me')
              : item.fromName || item.fromAddress}
          </span>
          <span className="min-w-0 flex-1 truncate text-text-tertiary">
            {item.snippet}
          </span>
          <span className="shrink-0 text-text-tertiary">
            {new Date(item.receivedAt).toLocaleString(i18n.language)}
          </span>
        </button>
      ))}
    </div>
  )
}
