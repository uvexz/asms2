import { useEffect, useRef, useState } from 'react'
import { RiMegaphoneLine } from '@remixicon/react'
import { useTranslation } from 'react-i18next'

import { Announcement } from '#/components/base/announcement/announcement'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'
import { MarkdownContent } from '#/components/application/ui/markdown-content'
import {
  ANNOUNCEMENT_DISMISS_STORAGE_KEY,
  announcementFingerprint,
  getActiveAnnouncementDismissal,
  serializeAnnouncementDismissal,
} from '#/lib/announcement'

/**
 * 全站右下角悬浮公告：挂载于根布局，仅显示图标与 Markdown 正文。
 * 关闭记录存 localStorage，同一公告 24 小时内不再显示；内容变更或到期后重新显示。
 */
export function SiteAnnouncement({ markdown }: { markdown: string }) {
  const { t } = useTranslation('common')
  const { progress, onScroll } = useScrollFade()
  const normalized = markdown.trim()
  const fingerprint = announcementFingerprint(normalized)
  const [visibility, setVisibility] = useState({
    source: normalized,
    hidden: true,
  })
  const [dismissEpoch, setDismissEpoch] = useState(0)
  const scheduleExpiryRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (!normalized) return undefined

    let timer: ReturnType<typeof setTimeout> | undefined
    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    }
    const readRaw = (): string | null => {
      try {
        return window.localStorage.getItem(ANNOUNCEMENT_DISMISS_STORAGE_KEY)
      } catch {
        return null
      }
    }
    const reveal = () => {
      setVisibility({ source: normalized, hidden: false })
      setDismissEpoch((value) => value + 1)
    }
    const scheduleExpiry = () => {
      clearTimer()
      const active = getActiveAnnouncementDismissal(
        normalized,
        readRaw(),
        Date.now(),
      )
      if (!active) return
      timer = setTimeout(
        reveal,
        Math.max(0, active.until - Date.now()) + 50,
      )
    }
    const sync = () => {
      clearTimer()
      const active = getActiveAnnouncementDismissal(
        normalized,
        readRaw(),
        Date.now(),
      )
      if (active) {
        setVisibility({ source: normalized, hidden: true })
        timer = setTimeout(
          reveal,
          Math.max(0, active.until - Date.now()) + 50,
        )
        return
      }
      reveal()
    }
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === ANNOUNCEMENT_DISMISS_STORAGE_KEY ||
        event.key === null
      ) {
        sync()
      }
    }

    scheduleExpiryRef.current = scheduleExpiry
    sync()
    window.addEventListener('storage', onStorage)
    return () => {
      clearTimer()
      window.removeEventListener('storage', onStorage)
      scheduleExpiryRef.current = () => {}
    }
  }, [fingerprint, normalized])

  if (!normalized || visibility.source !== normalized || visibility.hidden) {
    return null
  }

  function handleDismiss() {
    const serialized = serializeAnnouncementDismissal(normalized)
    try {
      window.localStorage.setItem(ANNOUNCEMENT_DISMISS_STORAGE_KEY, serialized)
    } catch {
      // 浏览器禁用本地存储时，当前页面仍正常关闭，只是刷新后无法记忆
    }
    // 只排定到期重现的定时器，退出动画交给 Announcement 自己完成
    scheduleExpiryRef.current()
  }

  return (
    <div className="pointer-events-none fixed right-3 bottom-3 z-50 w-[calc(100vw-24px)] max-w-sm sm:right-6 sm:bottom-6">
      <Announcement
        key={`${normalized}:${dismissEpoch}`}
        role="region"
        aria-label={t('siteAnnouncement')}
        icon={RiMegaphoneLine}
        description={
          <div className="relative mt-2 max-h-80">
            <div
              role="region"
              aria-label={t('siteAnnouncementContent')}
              tabIndex={0}
              onScroll={onScroll}
              className="max-h-80 overflow-y-auto overscroll-contain rounded-md pe-1 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
            >
              <MarkdownContent source={normalized} />
            </div>
            <ScrollFade
              progress={progress}
              surfaceClassName="from-background-primary-default"
            />
          </div>
        }
        dismissible
        onDismiss={handleDismiss}
        closeClassName="top-6 end-6"
        closeLabel={t('closeSiteAnnouncement')}
        introDelay={0.2}
        className="pointer-events-auto p-6 shadow-dropdown"
      />
    </div>
  )
}
