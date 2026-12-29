import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { RiMegaphoneLine } from '@remixicon/react'
import { describe, expect, it, vi } from 'vitest'

import { Announcement } from '#/components/base/announcement/announcement'
import { MarkdownContent } from '#/components/application/ui/markdown-content'
import { SiteAnnouncement } from '#/components/application/ui/site-announcement'
import { ReaderPlaceholder } from '#/components/mail/message-reader'
import {
  ANNOUNCEMENT_DISMISS_DURATION_MS,
  ANNOUNCEMENT_DISMISS_STORAGE_KEY,
  announcementFingerprint,
  getActiveAnnouncementDismissal,
  isAnnouncementDismissed,
  parseAnnouncementDismissal,
  serializeAnnouncementDismissal,
} from '#/lib/announcement'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function renderMarkdown(source: string): string {
  return renderToStaticMarkup(createElement(MarkdownContent, { source }))
}

describe('公告 Markdown 渲染', () => {
  it('渲染标题、列表、引用、表格、行内代码与外链', () => {
    const html = renderMarkdown(
      [
        '## 维护通知',
        '',
        '- **今晚** 23:00 维护',
        '- 详情见 `runbook`',
        '',
        '> 期间收发可能有短暂延迟',
        '',
        '| 时间 | 状态 |',
        '| --- | --- |',
        '| 23:00 | 维护 |',
        '',
        '[查看详情](https://example.com/notice)',
      ].join('\n'),
    )

    expect(html).toContain('<h2')
    expect(html).toContain('<strong>今晚</strong>')
    expect(html).toContain('<ul')
    expect(html).toContain('<blockquote')
    expect(html).toContain('<table')
    expect(html).toContain('runbook')
    expect(html).toContain('href="https://example.com/notice"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('不执行原始 HTML，并拦截危险链接协议', () => {
    const html = renderMarkdown(
      [
        '<script>alert(1)</script>',
        '<img src="x" onerror="alert(1)">',
        '[js](javascript:alert(1))',
        '[data](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
      ].join('\n\n'),
    )

    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('data:text/html')
    expect(html).not.toContain('<a ')
  })

  it('空白公告不输出内容', () => {
    expect(renderMarkdown('   \n\n')).toBe('')
  })
})

describe('右下角 Announcement 外观', () => {
  it('不传标题时只显示图标与正文，并使用加大的 p-6 内边距与对齐的关闭按钮', () => {
    const html = renderToStaticMarkup(
      createElement(Announcement, {
        icon: RiMegaphoneLine,
        description: createElement(MarkdownContent, {
          source: '**重要**：今晚维护',
        }),
        dismissible: true,
        closeLabel: 'close-announcement',
        className: 'p-6 shadow-dropdown',
        closeClassName: 'top-6 end-6',
      }),
    )

    const cardClasses =
      html.match(/^<div class="([^"]+)"/)?.[1]?.split(' ') ?? []
    expect(cardClasses).toContain('p-6')
    expect(cardClasses).not.toContain('p-3')
    expect(html).toContain('top-6')
    expect(html).toContain('end-6')
    expect(html).not.toContain('<p class="w-full text-body-medium')
    expect(html).not.toContain('站点公告')
    expect(html).toContain('<strong>重要</strong>')
    expect(html).not.toMatch(/<p[^>]*><div/)
  })

  it('SiteAnnouncement 在读取本地关闭记录前不做服务端/首帧输出', () => {
    expect(
      renderToStaticMarkup(
        createElement(SiteAnnouncement, { markdown: '今晚维护' }),
      ),
    ).toBe('')
  })

  it('邮箱未选邮件空态不嵌入公告', () => {
    const html = renderToStaticMarkup(createElement(ReaderPlaceholder))
    expect(html).toContain('reader.selectMessage')
    expect(html).not.toContain('<aside')
  })
})

describe('公告 24 小时关闭记忆', () => {
  const now = 1_800_000_000_000
  const source = '**维护通知**\n\n今晚 23:00 维护'
  const dismissedAt = serializeAnnouncementDismissal(source, now)

  it('记录 24 小时有效期，到期边界前隐藏、到期后恢复显示', () => {
    const record = parseAnnouncementDismissal(dismissedAt)
    expect(record?.until).toBe(now + ANNOUNCEMENT_DISMISS_DURATION_MS)
    expect(ANNOUNCEMENT_DISMISS_DURATION_MS).toBe(24 * 60 * 60 * 1000)
    expect(ANNOUNCEMENT_DISMISS_STORAGE_KEY).toBe(
      'asms2:site-announcement-dismissal',
    )

    expect(isAnnouncementDismissed(source, dismissedAt, now)).toBe(true)
    expect(
      isAnnouncementDismissed(
        source,
        dismissedAt,
        now + ANNOUNCEMENT_DISMISS_DURATION_MS - 1,
      ),
    ).toBe(true)
    expect(
      isAnnouncementDismissed(
        source,
        dismissedAt,
        now + ANNOUNCEMENT_DISMISS_DURATION_MS,
      ),
    ).toBe(false)
    expect(
      getActiveAnnouncementDismissal(
        source,
        dismissedAt,
        now + ANNOUNCEMENT_DISMISS_DURATION_MS,
      ),
    ).toBeNull()
  })

  it('忽略首尾空白的非实质差异，但公告内容变更后立即重新显示', () => {
    expect(
      isAnnouncementDismissed(`  \n${source}\n  `, dismissedAt, now + 1000),
    ).toBe(true)
    expect(
      isAnnouncementDismissed(
        `${source}\n\n补充一条说明`,
        dismissedAt,
        now + 1000,
      ),
    ).toBe(false)
    expect(announcementFingerprint(` ${source} `)).toBe(
      announcementFingerprint(source),
    )
  })

  it('空值、损坏 JSON、非法字段或错误类型的本地记录均按未关闭处理', () => {
    for (const raw of [
      null,
      '',
      '{broken json',
      'null',
      '[]',
      JSON.stringify({ fingerprint: 123, until: now + 1000 }),
      JSON.stringify({
        fingerprint: announcementFingerprint(source),
        until: 'x',
      }),
      JSON.stringify({
        fingerprint: announcementFingerprint(source),
        until: Number.POSITIVE_INFINITY,
      }),
    ]) {
      expect(parseAnnouncementDismissal(raw)).toBeNull()
      expect(isAnnouncementDismissed(source, raw, now)).toBe(false)
    }
  })
})
