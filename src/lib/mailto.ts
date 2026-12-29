import { splitAddressList } from '#/lib/email-address'

/** mailto 桥接页与 MailShell 之间的通信协议常量。 */
export const MAILTO_BRIDGE_PATH = '/mailto-bridge.html'
export const MAILTO_BRIDGE_CHANNEL = 'asms2-mailto'
export const MAILTO_BRIDGE_STORAGE_KEY = 'asms2:mailto-event'

/** 与 ComposeOptions 对齐的预填字段（避免 lib 反向依赖组件目录）。 */
export interface MailtoFields {
  to?: string
  cc?: string
  bcc?: string
  subject?: string
  text?: string
}

const MAX_ADDRESS_FIELD_CHARS = 2_000
const MAX_RECIPIENTS_PER_FIELD = 50
/** 对齐服务端 validation.ts 的 subject 上限。 */
const MAX_SUBJECT_CHARS = 200
/** 控制桥接 URL 总长，避免超长预填正文超出浏览器 URL 限制。 */
const MAX_BODY_CHARS = 20_000

function decodePercent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    // 邮件里未编码的 `%` 会让 decodeURIComponent 抛错，原样保留即可
    return value
  }
}

/** 剥离 C0/DEL 控制字符（防头注入）；不用正则字面量以避开 no-control-regex 误报。 */
function stripControlChars(
  input: string,
  mode: 'strip' | 'space' | 'multiline',
): string {
  let out = ''
  for (const char of input) {
    const code = char.charCodeAt(0)
    if (mode === 'multiline' && (code === 10 || code === 9)) {
      out += char
    } else if (code < 32 || code === 127) {
      if (mode !== 'strip') out += ' '
    } else {
      out += char
    }
  }
  return out
}

function cleanAddress(raw: string): string {
  return stripControlChars(raw, 'strip').trim()
}

function collectRecipients(
  values: string[],
  extraPath?: string[],
): string | undefined {
  const seen = new Set<string>()
  const result: string[] = []
  const inputs = extraPath ? [...extraPath, ...values] : values
  for (const chunk of inputs) {
    for (const item of splitAddressList(chunk)) {
      const cleaned = cleanAddress(item)
      const key = cleaned.toLowerCase()
      if (!cleaned || seen.has(key)) continue
      seen.add(key)
      result.push(cleaned)
      if (result.length >= MAX_RECIPIENTS_PER_FIELD) break
    }
    if (result.length >= MAX_RECIPIENTS_PER_FIELD) break
  }
  if (result.length === 0) return undefined
  const joined = result.join(', ')
  return joined.length > MAX_ADDRESS_FIELD_CHARS
    ? joined.slice(0, MAX_ADDRESS_FIELD_CHARS)
    : joined
}

function cleanSubject(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const cleaned = stripControlChars(raw, 'space').replace(/\s+/g, ' ').trim()
  return cleaned ? cleaned.slice(0, MAX_SUBJECT_CHARS) : undefined
}

function cleanBody(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const normalized = raw.replace(/\r\n|\r/g, '\n')
  const cleaned = stripControlChars(normalized, 'multiline').trim()
  return cleaned ? cleaned.slice(0, MAX_BODY_CHARS) : undefined
}

/**
 * 解析 `mailto:` URI（RFC 6068）为写信预填参数。
 * 路径收件人与 `to=` 查询参数合并，`+` 不做空格替换（保护地址里的 `+tag`）。
 * 没有任何可用预填字段时返回 null，调用方保持原生行为。
 */
export function parseMailtoHref(href: string): MailtoFields | null {
  const trimmed = href.trim()
  if (!/^mailto:/i.test(trimmed)) return null
  const rest = trimmed.slice(trimmed.indexOf(':') + 1)
  const qIndex = rest.indexOf('?')
  const addressPart = qIndex === -1 ? rest : rest.slice(0, qIndex)
  const queryPart = qIndex === -1 ? '' : rest.slice(qIndex + 1)

  const headers = new Map<string, string[]>()
  if (queryPart) {
    for (const pair of queryPart.split('&')) {
      if (!pair) continue
      const eq = pair.indexOf('=')
      const rawKey = eq === -1 ? pair : pair.slice(0, eq)
      const rawVal = eq === -1 ? '' : pair.slice(eq + 1)
      const key = decodePercent(rawKey).trim().toLowerCase()
      const val = decodePercent(rawVal)
      const list = headers.get(key)
      if (list) list.push(val)
      else headers.set(key, [val])
    }
  }

  const pathRecipients = addressPart
    .split(',')
    .map((item) => cleanAddress(decodePercent(item)))
    .filter(Boolean)

  const fields: MailtoFields = {}
  const to = collectRecipients(headers.get('to') ?? [], pathRecipients)
  const cc = collectRecipients(headers.get('cc') ?? [])
  const bcc = collectRecipients(headers.get('bcc') ?? [])
  const subject = cleanSubject(headers.get('subject')?.[0])
  const text = cleanBody(headers.get('body')?.[0])
  if (to) fields.to = to
  if (cc) fields.cc = cc
  if (bcc) fields.bcc = bcc
  if (subject) fields.subject = subject
  if (text) fields.text = text

  return to || cc || bcc || subject || text ? fields : null
}

function buildBridgeHref(fields: MailtoFields): string {
  const params = new URLSearchParams()
  if (fields.to) params.set('to', fields.to)
  if (fields.cc) params.set('cc', fields.cc)
  if (fields.bcc) params.set('bcc', fields.bcc)
  if (fields.subject) params.set('subject', fields.subject)
  if (fields.text) params.set('text', fields.text)
  return `${MAILTO_BRIDGE_PATH}?${params.toString()}`
}

function decodeHtmlAttribute(value: string): string {
  return value.replace(
    /&(amp|quot|lt|gt|apos|#\d+|#x[0-9a-f]+);/gi,
    (entity, name: string) => {
      switch (name.toLowerCase()) {
        case 'amp':
          return '&'
        case 'quot':
          return '"'
        case 'lt':
          return '<'
        case 'gt':
          return '>'
        case 'apos':
          return "'"
        default: {
          const hex = name[1].toLowerCase() === 'x'
          const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10)
          if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff)
            return entity
          try {
            return String.fromCodePoint(code)
          } catch {
            return entity
          }
        }
      }
    },
  )
}

/**
 * 把已净化邮件 HTML 中 `<a href="mailto:...">` 的链接重写到同源桥接页。
 *
 * 邮件 iframe 故意不开 allow-scripts 且 `<base target="_blank">`，沙箱内既跑不了
 * 拦截脚本、也不能从父页改 DOM。重写后点击会在新标签页打开静态桥接页，由它通过
 * BroadcastChannel 通知已打开的 `/mail` 标签页调 openCompose，随后自动关页。
 * 保留原 `target="_blank"` 与 `rel="noopener noreferrer nofollow"`。
 */
export function rewriteMailtoLinksInHtml(html: string): string {
  if (!/mailto:/i.test(html)) return html
  return html.replace(/<a\b[^>]*>/gi, (tag) => {
    const hrefMatch = tag.match(/\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i)
    if (!hrefMatch) return tag
    const rawValue = hrefMatch[2] || hrefMatch[3] || hrefMatch[4] || ''
    const decoded = decodeHtmlAttribute(rawValue)
    if (!/^\s*mailto:/i.test(decoded)) return tag
    const fields = parseMailtoHref(decoded)
    if (!fields) return tag
    const escapedHref = buildBridgeHref(fields)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
    return tag.replace(hrefMatch[0], `href="${escapedHref}"`)
  })
}
