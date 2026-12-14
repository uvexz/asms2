import sanitizeHtml from 'sanitize-html'

/**
 * style 取值守卫。
 *
 * `allowedStyles` 只按「属性名」放行，属性值仍要单独约束：
 *   - `url()` / `expression()` / `image-set()` / `javascript:` 能引外部资源或执行脚本；
 *   - `vw` / `vh` / `vmin` / `vmax` 等视口单位能把元素撑满整个 iframe
 *     （配合定位属性就是全屏遮罩），`calc(100vw)` 这类嵌套写法同样要拦。
 * 括号整体放行是为了 `rgb(...)` / `rgba(...)` 这类合法取值，危险函数靠前置否定断言拦掉。
 */
const SAFE_VALUE =
  /^(?!.*(?:url|expression|image-set|javascript)\s*[:(])(?!.*\d(?:vw|vh|vmin|vmax|vi|vb)\b)[\w\s#.,%()'"-]+$/i

/** 单个长度 token：单位白名单里没有视口单位 */
const LENGTH_TOKEN = String.raw`(?:-?\d+(?:\.\d+)?(?:px|%|em|rem|pt|ex|ch)?|auto|normal|inherit|initial|unset)`
/** 1~4 个长度 token，覆盖 margin / padding / border-width / border-radius 简写 */
const SAFE_LENGTH = new RegExp(
  `^${LENGTH_TOKEN}(?:\\s+${LENGTH_TOKEN}){0,3}$`,
  'i',
)

const SAFE_COLOR =
  /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d\s,.%/]+\)|hsla?\([\d\s,.%/]+\))$/i

/**
 * 允许保留的 CSS 属性。
 *
 * 渲染在 sandbox iframe 里（无 `allow-scripts`，CSP `style-src 'unsafe-inline'`），
 * 脚本执行已被掐死，但 CSS 不受 CSP 约束 —— 放行 `position` / `z-index` /
 * `transform` / `background-image` 就能在 iframe 内做全屏遮罩，伪造「请重新登录」
 * 之类的界面做视觉钓鱼。这里用白名单而不是黑名单：属性名的大小写写法、
 * 厂商前缀与未来新增属性都默认落空。
 */
const ALLOWED_STYLES: Record<string, RegExp[]> = {
  color: [SAFE_COLOR],
  'background-color': [SAFE_COLOR],
  'font-family': [SAFE_VALUE],
  'font-size': [SAFE_LENGTH],
  'font-weight': [SAFE_VALUE],
  'font-style': [SAFE_VALUE],
  'font-variant': [SAFE_VALUE],
  'line-height': [SAFE_LENGTH],
  'letter-spacing': [SAFE_LENGTH],
  'text-align': [SAFE_VALUE],
  'text-decoration': [SAFE_VALUE],
  'text-indent': [SAFE_LENGTH],
  'text-transform': [SAFE_VALUE],
  'vertical-align': [SAFE_LENGTH, SAFE_VALUE],
  'white-space': [SAFE_VALUE],
  'word-break': [SAFE_VALUE],
  'word-wrap': [SAFE_VALUE],
  direction: [SAFE_VALUE],
  margin: [SAFE_LENGTH],
  'margin-top': [SAFE_LENGTH],
  'margin-right': [SAFE_LENGTH],
  'margin-bottom': [SAFE_LENGTH],
  'margin-left': [SAFE_LENGTH],
  padding: [SAFE_LENGTH],
  'padding-top': [SAFE_LENGTH],
  'padding-right': [SAFE_LENGTH],
  'padding-bottom': [SAFE_LENGTH],
  'padding-left': [SAFE_LENGTH],
  border: [SAFE_VALUE],
  'border-top': [SAFE_VALUE],
  'border-right': [SAFE_VALUE],
  'border-bottom': [SAFE_VALUE],
  'border-left': [SAFE_VALUE],
  'border-color': [SAFE_COLOR, SAFE_VALUE],
  'border-style': [SAFE_VALUE],
  'border-width': [SAFE_LENGTH],
  'border-radius': [SAFE_LENGTH],
  'border-collapse': [SAFE_VALUE],
  'border-spacing': [SAFE_LENGTH],
  width: [SAFE_LENGTH],
  height: [SAFE_LENGTH],
  'max-width': [SAFE_LENGTH],
  'min-width': [SAFE_LENGTH],
  'max-height': [SAFE_LENGTH],
  'min-height': [SAFE_LENGTH],
  'table-layout': [SAFE_VALUE],
  'list-style-type': [SAFE_VALUE],
}

/**
 * 邮件 HTML 的双保险之一（另一层是前端 sandbox iframe）。
 * 只允许邮件里常见的安全标签，去掉脚本、表单、iframe 与事件属性。
 */
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'a',
    'abbr',
    'b',
    'blockquote',
    'br',
    'caption',
    'center',
    'code',
    'col',
    'colgroup',
    'dd',
    'div',
    'dl',
    'dt',
    'em',
    'font',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'hr',
    'i',
    'img',
    'li',
    'ol',
    'p',
    'pre',
    's',
    'small',
    'span',
    'strong',
    'sub',
    'sup',
    'table',
    'tbody',
    'td',
    'tfoot',
    'th',
    'thead',
    'tr',
    'u',
    'ul',
  ],
  allowedAttributes: {
    '*': [
      'style',
      'class',
      'align',
      'valign',
      'width',
      'height',
      'bgcolor',
      'color',
      'dir',
      'colspan',
      'rowspan',
    ],
    a: ['href', 'name', 'title', 'target', 'rel'],
    // srcset 保留：sanitize-html 会逐个候选调 naughtyHref('img', url) 做协议校验，
    // 危险协议进不来；远程图片与 src 一样默认被 iframe 的 CSP `img-src data: cid:` 挡住。
    // `data:` 在 img 上下文里无法执行（浏览器按图片解码，text/html 直接解码失败）。
    img: ['src', 'alt', 'title', 'width', 'height', 'srcset'],
    font: ['color', 'face', 'size'],
  },
  // 必须在 '*' 上给规则：filterCss 找不到对应 selector 时会原样放行整个 style 属性
  allowedStyles: { '*': ALLOWED_STYLES },
  allowedSchemes: ['http', 'https', 'mailto'],
  // a 与 img 的协议必须分别收紧：只写 allowedSchemesByTag.img 时，a 会回落到
  // allowedSchemes，从而放行 <a href="data:text/html;base64,...">（审计 H2）。
  // data: / cid: 只对图片有意义（内联附件与 base64 图片）。
  allowedSchemesByTag: {
    a: ['http', 'https', 'mailto'],
    img: ['http', 'https', 'cid', 'data'],
  },
  allowProtocolRelative: false,
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: {
        ...attribs,
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
      },
    }),
  },
  disallowedTagsMode: 'discard',
}

export function sanitizeEmailHtml(html: string): string {
  return sanitizeHtml(html, OPTIONS)
}

/** 输入必须已经过 sanitizeEmailHtml；避免为了生成纯文本再解析一遍 HTML */
export function sanitizedHtmlToText(html: string): string {
  return html
    .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

export function makeSnippet(text: string | null | undefined, limit = 160) {
  if (!text) return ''
  return text.replace(/\s+/g, ' ').trim().slice(0, limit)
}

/**
 * 安全序列化邮件头。
 *
 * 不能对 `JSON.stringify(headers)` 直接 `slice()`：截断可能切在字符串或键名
 * 中间，落库后就是非法 JSON，导出 EML/MBOX 时 `JSON.parse` 会直接 500。
 * 这里逐个键值截断，并在达到预算前停止，保证输出始终是合法 JSON。
 */
export function serializeHeaders(
  headers: Record<string, string>,
  maxChars = 20_000,
): string {
  const output: Record<string, string> = {}
  let size = 2
  for (const [rawKey, rawValue] of Object.entries(headers)) {
    const key = rawKey.slice(0, 200)
    const value = String(rawValue)
      .replace(/[\r\n]+/g, ' ')
      .slice(0, 4_000)
    const entrySize =
      JSON.stringify(key).length + JSON.stringify(value).length + 4
    if (size + entrySize > maxChars) break
    output[key] = value
    size += entrySize
  }
  return JSON.stringify(output)
}

/** 读取历史 headersJson；损坏/截断的数据按空对象处理，不影响正文与导出 */
export function parseStoredHeaders(
  raw: string | null | undefined,
): Record<string, string> {
  if (!raw) return {}
  try {
    const value = JSON.parse(raw) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return value as Record<string, string>
  } catch {
    return {}
  }
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 纯文本写信：换行转段落，保留基本可读性 */
export function textToHtml(text: string): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('')
  return `<div>${paragraphs}</div>`
}
