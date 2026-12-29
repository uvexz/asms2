import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { MarkdownContent } from '#/components/application/ui/markdown-content'
import { SiteAnnouncement } from '#/components/application/ui/site-announcement'
import { ReaderPlaceholder } from '#/components/mail/message-reader'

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

describe('全局右下角公告', () => {
  it('使用 BoardUI Announcement 固定在右下角并渲染 Markdown', () => {
    const html = renderToStaticMarkup(
      createElement(SiteAnnouncement, {
        markdown: '**重要**：今晚维护',
      }),
    )

    expect(html).toContain('fixed')
    expect(html).toContain('right-3')
    expect(html).toContain('bottom-3')
    expect(html).toContain('sm:right-6')
    expect(html).toContain('sm:bottom-6')
    expect(html).toContain('aria-label="siteAnnouncement"')
    expect(html).toContain('aria-label="closeSiteAnnouncement"')
    expect(html).toContain('<strong>重要</strong>')
    // 富文本 description 放在 div 中，避免块级 Markdown 嵌进 <p>
    expect(html).not.toMatch(/<p[^>]*><div/)
  })

  it('公告留空或纯空白时不渲染', () => {
    expect(
      renderToStaticMarkup(createElement(SiteAnnouncement, { markdown: '' })),
    ).toBe('')
    expect(
      renderToStaticMarkup(
        createElement(SiteAnnouncement, { markdown: '  \n ' }),
      ),
    ).toBe('')
  })

  it('邮箱未选邮件空态恢复为原占位内容', () => {
    const html = renderToStaticMarkup(createElement(ReaderPlaceholder))
    expect(html).toContain('reader.selectMessage')
    expect(html).toContain('reader.selectHint')
    expect(html).not.toContain('<aside')
  })
})
