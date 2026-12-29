import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { MarkdownContent } from '#/components/application/ui/markdown-content'
import { ReaderPlaceholder } from '#/components/mail/message-reader'

let currentAnnouncement = ''

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    getRouteApi: () => ({
      useLoaderData: () => ({
        site: { announcementMarkdown: currentAnnouncement },
      }),
      useNavigate: () => () => undefined,
    }),
  }
})

beforeEach(() => {
  currentAnnouncement = ''
})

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

describe('邮箱未选邮件空态公告位置', () => {
  it('公告展示在图标和“选择一封邮件开始阅读”上方', () => {
    currentAnnouncement = '**重要**：今晚维护'
    const html = renderToStaticMarkup(createElement(ReaderPlaceholder))

    const announcementIndex = html.indexOf('reader.announcementTitle')
    const svgIndex = html.indexOf('<svg')
    const promptIndex = html.indexOf('reader.selectMessage')

    expect(announcementIndex).toBeGreaterThan(-1)
    expect(svgIndex).toBeGreaterThan(announcementIndex)
    expect(promptIndex).toBeGreaterThan(svgIndex)
    expect(html).toContain('<strong>重要</strong>')
  })

  it('公告留空时不渲染公告卡片，保留原空态', () => {
    currentAnnouncement = '  \n '
    const html = renderToStaticMarkup(createElement(ReaderPlaceholder))

    expect(html).not.toContain('reader.announcementTitle')
    expect(html).not.toContain('<aside')
    expect(html).toContain('reader.selectMessage')
  })
})
