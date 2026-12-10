import { autolinksExtension } from '@tanstack/markdown/extensions/autolinks'
import { renderHtml } from '@tanstack/markdown/html'
import { parseMarkdown } from '@tanstack/markdown/parser'
import type {
  BlockNode,
  InlineNode,
  MarkdownDocument,
  ParseOptions,
  TableCellNode,
} from '@tanstack/markdown'

/**
 * 写信用的 Markdown 能力：解析一次，分别产出邮件 HTML 与纯文本正文。
 *
 * 选 TanStack Markdown 的理由：同步、零运行期依赖（浏览器包约 7KB gzip）、
 * 默认转义原始 HTML 并剥掉 `javascript:` 等可执行协议，AST 是纯对象，
 * 预览与发送能走同一条渲染路径。它不追求完整 CommonMark/GFM —— 对"写封邮件"
 * 这个场景，headings / 列表 / 引用 / 表格 / 代码 / 链接已经够用。
 *
 * 与通用 Markdown 的差异都是为邮件刻意调整的：
 * - 单换行按硬换行处理。邮件里按回车就是要断行，CommonMark 会把它当空格拼成一段；
 * - `---` 不再被吃成 frontmatter（正文第一行常常就是分隔线）；
 * - 裸链接自动成链接（`autolinksExtension`，只认 http/https）；
 * - 标题不生成 `id`；任务列表去掉复选框 —— 服务端 `sanitizeEmailHtml` 会把
 *   `id` 与 `<input>` 一起丢掉，预览里就不该出现收件人看不到的东西。
 */

/** 解析与渲染共用一份选项：`RenderOptions` 是 `ParseOptions` 的超集。 */
const COMPOSE_OPTIONS: ParseOptions = {
  frontmatter: false,
  headingIds: false,
  extensions: [autolinksExtension()],
}

/** 服务端 `sendSchema` 的上限：正文 10 万字符、HTML 20 万字符。 */
export const MAX_MARKDOWN_CHARS = 100_000
export const MAX_HTML_CHARS = 200_000

/**
 * 内联子节点里的换行转成硬换行节点。
 * 段落文本里的 `\n` 渲染出来只是空白，收件人看到的会是一整段。
 */
function normalizeInline(nodes: InlineNode[]): InlineNode[] {
  const next: InlineNode[] = []
  for (const node of nodes) {
    if (node.type === 'text' && node.value.includes('\n')) {
      node.value.split('\n').forEach((line, index) => {
        if (index > 0) next.push({ type: 'break' })
        if (line) next.push({ type: 'text', value: line })
      })
      continue
    }
    if (
      node.type === 'strong' ||
      node.type === 'emphasis' ||
      node.type === 'strike'
    ) {
      next.push({ ...node, children: normalizeInline(node.children) })
      continue
    }
    next.push(node)
  }
  return next
}

function normalizeCell(cell: TableCellNode): TableCellNode {
  return { ...cell, children: normalizeInline(cell.children) }
}

function normalizeBlocks(blocks: BlockNode[]): BlockNode[] {
  return blocks.map((block) => {
    switch (block.type) {
      case 'paragraph':
      case 'heading':
        return { ...block, children: normalizeInline(block.children) }
      case 'blockquote':
      case 'callout':
      case 'component':
        return { ...block, children: normalizeBlocks(block.children) }
      case 'list':
        return {
          ...block,
          items: block.items.map((item) => {
            const next = {
              ...item,
              children: normalizeBlocks(item.children),
            }
            // 任务列表的复选框在收件端活不下来（sanitize 会丢 <input>），
            // 这里一并去掉，预览才和发出去的邮件一致。
            delete next.checked
            return next
          }),
        }
      case 'table':
        return {
          ...block,
          header: block.header.map(normalizeCell),
          rows: block.rows.map((row) => row.map(normalizeCell)),
        }
      case 'footnotes':
        return {
          ...block,
          items: block.items.map((item) => ({
            ...item,
            children: normalizeBlocks(item.children),
          })),
        }
      default:
        return block
    }
  })
}

export function parseComposeMarkdown(source: string): MarkdownDocument {
  const document = parseMarkdown(source, COMPOSE_OPTIONS)
  return { ...document, children: normalizeBlocks(document.children) }
}

/**
 * 邮件客户端对 `<style>` 的支持很不稳，关键排版只能写进行内 `style`。
 * 这里只处理自己渲染出来的固定标签 —— 正文里的原始 HTML 默认是转义的，
 * 不会出现"文本里恰好有个 <p>"被误改的情况。
 */
const INLINE_STYLES: Record<string, string> = {
  p: 'margin:0 0 12px',
  a: 'color:#185fa5',
  blockquote:
    'margin:8px 0;padding-left:12px;border-left:3px solid #d1d5db;color:#4b5563',
  ul: 'margin:0 0 12px;padding-left:20px',
  ol: 'margin:0 0 12px;padding-left:20px',
  li: 'margin:2px 0',
  pre: 'margin:0 0 12px;padding:10px 12px;background-color:#f3f4f6;border-radius:6px;font-family:monospace;font-size:13px;white-space:pre-wrap',
  code: 'background-color:#f3f4f6;padding:1px 4px;border-radius:4px;font-family:monospace;font-size:13px',
  hr: 'margin:16px 0;border:0;border-top:1px solid #e5e7eb',
  table: 'width:100%;border-collapse:collapse;margin:0 0 12px;font-size:14px',
  th: 'border:1px solid #d1d5db;padding:6px 8px;vertical-align:top;background-color:#f3f4f6',
  td: 'border:1px solid #d1d5db;padding:6px 8px;vertical-align:top',
}

const HEADING_STYLES = [
  'margin:16px 0 8px;font-size:20px;line-height:1.4;color:#111827',
  'margin:16px 0 8px;font-size:18px;line-height:1.4;color:#111827',
  'margin:16px 0 8px;font-size:16px;line-height:1.4;color:#111827',
  'margin:16px 0 8px;font-size:15px;line-height:1.4;color:#111827',
  'margin:16px 0 8px;font-size:14px;line-height:1.4;color:#111827',
  'margin:16px 0 8px;font-size:14px;line-height:1.4;color:#111827',
]

/**
 * 给固定标签补上行内样式；标签上已经有 `style` 时（表格对齐）追加而不是覆盖。
 * `bareOnly` 只命中不带属性的标签（行内 `<code>` 与代码块里的 `<code class>` 要分开）。
 */
function addInlineStyle(
  html: string,
  tag: string,
  style: string,
  bareOnly = false,
): string {
  const pattern = new RegExp(`<${tag}(\\s[^>]*)?>`, 'g')
  return html.replace(pattern, (match, attributes: string | undefined) => {
    if (!attributes) return `<${tag} style="${style}">`
    if (bareOnly) return match
    if (/\sstyle="/.test(attributes)) {
      return match.replace(
        /\sstyle="([^"]*)"/,
        (_whole, current: string) => ` style="${current};${style}"`,
      )
    }
    return `<${tag}${attributes} style="${style}">`
  })
}

export function styleEmailHtml(html: string): string {
  let out = html
  for (const [tag, style] of Object.entries(INLINE_STYLES)) {
    // 代码块里的 <code class="language-*"> 已经有 <pre> 的底色，不再叠一层
    out = addInlineStyle(out, tag, style, tag === 'code')
  }
  HEADING_STYLES.forEach((style, index) => {
    out = addInlineStyle(out, `h${index + 1}`, style)
  })
  return out
}

function inlineToText(nodes: InlineNode[]): string {
  let out = ''
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
      case 'inlineCode':
        out += node.value
        break
      case 'break':
        out += '\n'
        break
      case 'strong':
      case 'emphasis':
      case 'strike':
      case 'inlineComponent':
        out += inlineToText(node.children)
        break
      case 'link': {
        const label = inlineToText(node.children) || node.href
        out += label === node.href ? label : `${label} (${node.href})`
        break
      }
      case 'image':
        out += node.alt || node.src
        break
      case 'footnoteReference':
        out += `[${node.number}]`
        break
      default:
        break
    }
  }
  return out
}

function tableRowToText(cells: TableCellNode[]): string {
  return cells.map((cell) => inlineToText(cell.children)).join(' | ')
}

function blockToText(node: BlockNode): string {
  switch (node.type) {
    case 'heading':
    case 'paragraph':
      return `${inlineToText(node.children)}\n`
    case 'code':
      return `${node.value}\n`
    case 'thematicBreak':
      return '---\n'
    case 'blockquote': {
      const inner = blocksToText(node.children).trimEnd()
      return `${inner
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n')}\n`
    }
    case 'list': {
      const start = node.start ?? 1
      const lines: string[] = []
      node.items.forEach((item, index) => {
        const marker = node.ordered ? `${start + index}. ` : '- '
        // 列表项内部的块直接相接：嵌套列表应紧跟在上一行下面，不要空行
        const body = item.children.map(blockToText).join('').trimEnd()
        const [first = '', ...rest] = body.split('\n')
        lines.push(`${marker}${first}`)
        for (const line of rest) {
          lines.push(line ? `${' '.repeat(marker.length)}${line}` : '')
        }
      })
      return `${lines.join('\n')}\n`
    }
    case 'table':
      return `${[
        tableRowToText(node.header),
        node.align.map(() => '---').join(' | '),
        ...node.rows.map(tableRowToText),
      ].join('\n')}\n`
    case 'footnotes':
      return `${node.items
        .map((item) => `[${item.number}] ${blocksToText(item.children).trim()}`)
        .join('\n')}\n`
    case 'callout':
    case 'component':
      return blocksToText(node.children)
    default:
      return ''
  }
}

function blocksToText(blocks: BlockNode[]): string {
  return blocks.map(blockToText).join('\n')
}

function tidyPlainText(text: string): string {
  return text
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 从已解析文档生成纯文本正文：给不渲染 HTML 的客户端和通知预览用。 */
export function documentToPlainText(document: MarkdownDocument): string {
  return tidyPlainText(blocksToText(document.children))
}

/** 从 Markdown 生成纯文本正文。 */
export function markdownToPlainText(source: string): string {
  return documentToPlainText(parseComposeMarkdown(source))
}

/** 从 Markdown 生成邮件 HTML 片段（已补行内样式，服务端还会再 sanitize 一次）。 */
export function markdownToEmailHtml(source: string): string {
  const html = renderHtml(parseComposeMarkdown(source), COMPOSE_OPTIONS)
  return html ? `<div>${styleEmailHtml(html)}</div>` : ''
}

export interface ComposeBody {
  html: string
  text: string
}

/** 写信页面的唯一入口：一次解析，拿到发送所需的两种正文。 */
export function renderComposeBody(source: string): ComposeBody {
  if (!source.trim()) return { html: '', text: '' }
  const document = parseComposeMarkdown(source)
  const html = renderHtml(document, COMPOSE_OPTIONS)
  const text = documentToPlainText(document)
  return {
    html: html ? `<div>${styleEmailHtml(html)}</div>` : '',
    // 纯文本提取失败时宁可直接发 Markdown 源码，也不要发出空正文
    text: text || source,
  }
}
