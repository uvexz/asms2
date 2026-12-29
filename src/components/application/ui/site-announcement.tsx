import { RiMegaphoneLine } from '@remixicon/react'
import { useTranslation } from 'react-i18next'

import { Announcement } from '#/components/base/announcement/announcement'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'
import { MarkdownContent } from '#/components/application/ui/markdown-content'

/** 全站右下角悬浮公告：挂载于根布局，空串隐藏，内容变更后重置关闭状态。 */
export function SiteAnnouncement({ markdown }: { markdown: string }) {
  const { t } = useTranslation('common')
  const { progress, onScroll } = useScrollFade()
  const source = markdown.trim()

  if (!source) return null

  return (
    <div className="pointer-events-none fixed right-3 bottom-3 z-50 w-[calc(100vw-24px)] max-w-sm sm:right-6 sm:bottom-6">
      <Announcement
        key={markdown}
        role="region"
        aria-label={t('siteAnnouncement')}
        icon={RiMegaphoneLine}
        title={t('siteAnnouncement')}
        description={
          <div className="relative max-h-80">
            <div
              role="region"
              aria-label={t('siteAnnouncementContent')}
              tabIndex={0}
              onScroll={onScroll}
              className="max-h-80 overflow-y-auto overscroll-contain rounded-md pe-1 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
            >
              <MarkdownContent source={markdown} />
            </div>
            <ScrollFade
              progress={progress}
              surfaceClassName="from-background-primary-default"
            />
          </div>
        }
        dismissible
        closeLabel={t('closeSiteAnnouncement')}
        introDelay={0.2}
        className="pointer-events-auto shadow-dropdown"
      />
    </div>
  )
}
