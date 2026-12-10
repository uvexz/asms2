import { describe, expect, it } from 'vitest'

import {
  markdownToEmailHtml,
  markdownToPlainText,
  parseComposeMarkdown,
  renderComposeBody,
} from '#/lib/markdown'

describe('写信 Markdown 渲染', () => {
  it('单换行渲染为硬换行（邮件里回车就是断行）', () => {
    const html = markdownToEmailHtml('第一行\n第二行')
    expect(html).toContain('第一行<br>第二行')
  })

  it('空行分段、标题不生成锚点 id', () => {
    const html = markdownToEmailHtml('# 标题\n\n第一段\n\n第二段')
    expect(html).toContain('<h1')
    expect(html).not.toContain('id="')
    expect(html.match(/<\/p>/g)?.length).toBe(2)
  })

  it('行首的 --- 是分隔线，不会被当成 frontmatter 吃掉', () => {
    const html = markdownToEmailHtml('---\n\n正文')
    expect(html).toContain('<hr')
    expect(html).toContain('正文')
  })

  it('裸链接自动成链接，只认 http/https', () => {
    const html = markdownToEmailHtml('看这个 https://example.com/a?b=1')
    expect(html).toContain('<a href="https://example.com/a?b=1"')
  })

  it('原始 HTML 被转义而不是执行', () => {
    const html = markdownToEmailHtml('<script>alert(1)</script>')
    expect(html).not.toContain('<script')
    expect(html).toContain('&lt;script&gt;')
  })

  it('javascript: 链接不生成 <a>', () => {
    const html = markdownToEmailHtml('[点我](javascript:alert(1))')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('<a ')
  })

  it('任务列表不输出 input（服务端 sanitize 会把它们丢掉）', () => {
    const html = markdownToEmailHtml('- [ ] 未完成\n- [x] 已完成')
    expect(html).not.toContain('<input')
    expect(html).toContain('未完成')
  })

  it('给邮件标签补行内样式，并与表格对齐样式共存', () => {
    const html = markdownToEmailHtml(
      '> 引用\n\n| 左 | 右 |\n| :-- | --: |\n| 1 | 2 |',
    )
    expect(html).toContain('<blockquote style="margin:8px 0;')
    expect(html).toContain('text-align:left')
    expect(html).toContain('border:1px solid #d1d5db')
  })

  it('代码块里的 code 不叠加行内 code 样式', () => {
    const html = markdownToEmailHtml('`行内`\n\n```js\nconst a = 1\n```')
    expect(html).toContain('<code style="background-color:#f3f4f6;')
    expect(html).toContain('<code class="language-js">')
  })

  it('空正文返回空串', () => {
    expect(renderComposeBody('   ')).toEqual({ html: '', text: '' })
  })
})

describe('写信纯文本正文', () => {
  it('列表、引用、表格都有可读的纯文本形态', () => {
    const text = markdownToPlainText(
      '- 一\n- 二\n\n> 引用\n\n| A | B |\n| --- | --- |\n| 1 | 2 |',
    )
    expect(text).toContain('- 一\n- 二')
    expect(text).toContain('> 引用')
    expect(text).toContain('A | B\n--- | ---\n1 | 2')
  })

  it('链接保留文字与地址，加粗等标记不残留', () => {
    const text = markdownToPlainText('**重点** [文档](https://example.com/doc)')
    expect(text).toBe('重点 文档 (https://example.com/doc)')
  })

  it('嵌套列表按标记宽度缩进', () => {
    const text = markdownToPlainText('- 一\n  - 1.1\n  - 1.2')
    expect(text).toBe('- 一\n  - 1.1\n  - 1.2')
  })

  it('图片取 alt 作为纯文本，没有 alt 时回退到地址', () => {
    expect(renderComposeBody('![图片](https://example.com/a.png)').text).toBe(
      '图片',
    )
    expect(renderComposeBody('![](https://example.com/a.png)').text).toBe(
      'https://example.com/a.png',
    )
  })
})

describe('写信 Markdown 解析', () => {
  it('解析结果可复用：预览与发送走同一份 AST 输入', () => {
    const source = '**加粗**\n\n- 列表'
    const document = parseComposeMarkdown(source)
    expect(document.children).toHaveLength(2)
    expect(renderComposeBody(source).html).toContain('<strong>加粗</strong>')
  })
})
