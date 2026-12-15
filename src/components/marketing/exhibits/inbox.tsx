import { useTranslation } from 'react-i18next'
import { RiAttachment2, RiSearchLine } from '@remixicon/react'

import { Avatar } from '#/components/base/avatar/avatar'
import { Counter } from '#/components/base/badges/counter'
import { cx } from '#/utils/cx'

/**
 * 落地页的图版。
 *
 * 每个图版都是真 DOM，不是截图：暗色模式跟着 token 一起翻，缩放不失真，
 * 也不额外增加图片请求。外壳统一为「灰底相框 + 白纸内页」两层，靠 1px
 * 细线分隔，不使用阴影。
 */

import { Frame, FOLDERS, MAILBOXES, MESSAGES } from './shared'

export function InboxExhibit() {
  const { t } = useTranslation('marketing')
  return (
    <Frame>
      <div className="flex md:h-[27rem]">
        <aside className="hidden w-46 shrink-0 flex-col border-e border-separator-border md:flex">
          <div className="flex flex-col gap-0.5 p-2.5">
            <p className="px-1.5 pb-1 font-mono text-caption-2-regular text-text-tertiary">
              {t('exhibits.mailboxes')}
            </p>
            {MAILBOXES.map((box) => (
              <div
                key={box.prefix}
                className={cx(
                  'flex items-center gap-2 rounded-lg px-1.5 py-1.5',
                  box.active && 'bg-background-secondary-default',
                )}
              >
                <span
                  aria-hidden
                  className={cx(
                    'size-1.5 shrink-0 rounded-full',
                    box.active
                      ? 'bg-accent-500'
                      : 'bg-background-tertiary-hover',
                  )}
                />
                <span
                  dir="ltr"
                  className="min-w-0 flex-1 truncate text-start font-mono text-body-2-medium text-text-primary"
                >
                  {box.prefix}
                </span>
                {box.unread > 0 ? (
                  <Counter color="neutral">{box.unread}</Counter>
                ) : (
                  <span className="text-caption-2-regular text-text-tertiary">
                    {box.kind}
                  </span>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-0.5 border-t border-separator-border p-2.5">
            {FOLDERS.map((folder) => (
              <div
                key={folder.label}
                className={cx(
                  'flex items-center gap-2 rounded-lg px-1.5 py-1',
                  folder.active && 'bg-background-secondary-default',
                )}
              >
                <folder.icon
                  className="size-3.5 shrink-0 text-foreground-icon-tertiary"
                  aria-hidden
                />
                <span
                  className={cx(
                    'flex-1 text-body-2-regular',
                    folder.active ? 'text-text-primary' : 'text-text-secondary',
                  )}
                >
                  {folder.label}
                </span>
                {folder.count > 0 ? (
                  <span className="font-mono text-caption-2-regular text-text-tertiary">
                    {folder.count}
                  </span>
                ) : null}
              </div>
            ))}
          </div>

          <p className="mt-auto border-t border-separator-border px-3 py-2.5 font-mono text-caption-2-regular text-text-tertiary">
            {t('exhibits.mailboxes')}
          </p>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col lg:w-72 lg:flex-none lg:border-e lg:border-separator-border">
          <div className="flex items-center gap-2 border-b border-separator-border px-3 py-2.5">
            <span className="text-body-2-medium text-text-primary">{t('exhibits.inbox')}</span>
            <span className="font-mono text-caption-2-regular text-text-tertiary">
              4
            </span>
            <RiSearchLine
              className="ms-auto size-3.5 text-foreground-icon-tertiary"
              aria-hidden
            />
          </div>

          <div className="flex flex-col">
            {MESSAGES.map((message) => (
              <div
                key={message.subject}
                className={cx(
                  'flex gap-2.5 border-b border-separator-border px-3 py-2.5 last:border-b-0',
                  message.unread && 'bg-background-secondary-default',
                )}
              >
                <Avatar
                  size="sm"
                  initials={message.initial}
                  className="mt-0.5"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span
                      className={cx(
                        'truncate text-body-2-medium',
                        message.unread
                          ? 'text-text-primary'
                          : 'text-text-secondary',
                      )}
                    >
                      {message.from}
                    </span>
                    <span className="ms-auto shrink-0 font-mono text-caption-2-regular text-text-tertiary">
                      {message.time}
                    </span>
                  </div>
                  <p
                    className={cx(
                      'mt-0.5 truncate text-body-2-regular',
                      message.unread
                        ? 'text-text-primary'
                        : 'text-text-secondary',
                    )}
                  >
                    {message.subject}
                  </p>
                  <p className="mt-0.5 truncate text-caption-1-regular text-text-tertiary">
                    {message.snippet}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="hidden min-w-0 flex-1 flex-col lg:flex">
          <div className="border-b border-separator-border px-4 py-3">
            <p className="text-body-medium text-text-primary">{t('exhibits.verifyDevice')}</p>
            <div className="mt-2 flex items-center gap-2">
              <Avatar size="xs" initials="G" />
              <span className="min-w-0 truncate text-caption-1-regular text-text-secondary">
                GitHub · notifications@github.com
              </span>
              <span className="ms-auto shrink-0 font-mono text-caption-2-regular text-text-tertiary">
                09:41
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4 border-b border-separator-border px-4 py-2 text-caption-1-regular text-text-secondary">
            <span>{t('exhibits.reply')}</span>
            <span>{t('exhibits.forward')}</span>
            <span className="ms-auto truncate font-mono text-caption-2-regular text-text-tertiary">
              k7fq2m9x@mail.example.com
            </span>
          </div>

          <div className="flex flex-1 flex-col gap-3 px-4 py-4">
            <p className="text-body-2-regular text-text-secondary">
              {t('exhibits.verifyBody')}
            </p>
            <p
              dir="ltr"
              className="text-start font-mono text-title-1-medium tracking-wider text-text-primary"
            >
              482 913
            </p>
            <p className="text-body-2-regular text-text-secondary">
              {t('exhibits.ignore')}
            </p>

            <div className="rounded-lg border border-separator-border bg-background-secondary-default px-3 py-2">
              <p className="text-caption-1-semibold text-text-primary">
                {t('exhibits.notYou')}
              </p>
              <p className="mt-0.5 text-caption-1-regular text-text-secondary">
                {t('exhibits.changePassword')}
              </p>
            </div>

            <p className="font-mono text-caption-2-regular text-text-tertiary">
              GitHub, Inc. · 88 Colin P Kelly Jr St
            </p>

            <div className="mt-auto flex items-center gap-1.5 border-t border-separator-border pt-2.5 text-caption-1-regular text-text-tertiary">
              <RiAttachment2 className="size-3.5 shrink-0" aria-hidden />2
              {t('exhibits.attachmentsMeta')}
            </div>
          </div>
        </div>
      </div>
    </Frame>
  )
}
