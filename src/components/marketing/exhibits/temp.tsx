import { useTranslation } from 'react-i18next'

import { Avatar } from '#/components/base/avatar/avatar'
import { StatusDot } from '#/components/base/badges/status-dot'

/**
 * 落地页的图版。
 *
 * 每个图版都是真 DOM，不是截图：暗色模式跟着 token 一起翻，缩放不失真，
 * 也不额外增加图片请求。外壳统一为「灰底相框 + 白纸内页」两层，靠 1px
 * 细线分隔，不使用阴影。
 */

import { Frame } from './shared'

export function TempExhibit({ ttlLabel }: { ttlLabel: string }) {
  const { t } = useTranslation('marketing')
  return (
    <Frame>
      <div className="grid md:grid-cols-2">
        <div className="flex flex-col p-5 md:p-6">
          <span
            dir="ltr"
            className="inline-flex w-fit items-center rounded-full border border-separator-border px-2.5 py-1 text-start font-mono text-caption-1-regular text-text-secondary"
          >
            k7fq2m9x@mail.example.com
          </span>

          <div className="mt-8 flex items-end gap-3">
            <span
              dir="ltr"
              className="text-start font-mono text-display-4-medium tabular-nums text-text-primary"
            >
              00:47
            </span>
            <span className="pb-1.5 text-body-2-regular text-text-tertiary">
              / {ttlLabel}
            </span>
          </div>

          <div
            className="mt-3 h-1 w-full overflow-hidden rounded-full bg-background-tertiary-default"
            role="img"
            aria-label={t('exhibits.tempRemainingAria', {
            ttl: ttlLabel,
            remaining: 47,
          })}
          >
            <div className="h-full w-[78%] rounded-full bg-accent-500" />
          </div>

          <p className="mt-3 text-caption-1-regular text-text-secondary">
            {t('exhibits.validUntil')}{' '}
            <span dir="ltr" className="font-mono">
              2026-11-19 01:12
            </span>
          </p>
        </div>

        <div className="flex flex-col justify-center border-t border-separator-border p-5 md:border-s md:border-t-0 md:p-6">
          <p className="font-mono text-caption-2-regular text-text-tertiary">
            {t('exhibits.newMail')}
          </p>
          <div className="mt-2 rounded-xl border border-separator-border bg-background-secondary-default p-3">
            <div className="flex items-center gap-2">
              <Avatar size="xs" initials="G" />
              <span className="text-body-2-medium text-text-primary">
                GitHub
              </span>
            </div>
            <p className="mt-2 text-body-2-medium text-text-primary">
              {t('exhibits.verifyDevice')}
            </p>
            <p className="mt-0.5 text-caption-1-regular text-text-secondary">
              Your verification code is 482 913; valid for 10 minutes.
            </p>
          </div>

          <p className="mt-3 flex items-center gap-1.5 text-caption-1-regular text-text-secondary">
            <StatusDot color="green" />
            {t('exhibits.receivedOne')} · {t('exhibits.retainedAt')}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1 border-t border-separator-border bg-background-secondary-default px-5 py-3 text-caption-2-regular text-text-secondary md:px-6">
        <p className="flex flex-wrap gap-x-3 md:flex-nowrap">
          <span className="whitespace-nowrap font-mono md:w-20">
          {t('exhibits.minute')}
        </span>
          <span className="whitespace-nowrap md:w-20">
          {t('exhibits.receivedOne')}
        </span>
          <span className="whitespace-nowrap text-text-primary">
            {t('exhibits.retainedAt')}
          </span>
        </p>
        <p className="flex flex-wrap gap-x-3 md:flex-nowrap">
          <span className="whitespace-nowrap font-mono md:w-20">
          {t('exhibits.fullHour')}
        </span>
          <span className="whitespace-nowrap md:w-20">
          {t('exhibits.noMail')}
        </span>
          <span className="whitespace-nowrap">
            {t('exhibits.expiredNoMore')}
          </span>
        </p>
      </div>
    </Frame>
  )
}
