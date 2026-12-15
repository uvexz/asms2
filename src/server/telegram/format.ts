import type { Locale } from '#/i18n/config'
import { getServerT } from '#/i18n/server'
import { escapeHtml } from '#/server/mail/content'

/**
 * Telegram 消息渲染（统一 HTML parse_mode）。
 * 所有来自邮件的字段都必须 escapeHtml，否则主题里的 < > 会让整条消息解析失败。
 */

export function truncateText(value: string, limit: number): string {
  if (value.length <= limit) return value
  return `${value.slice(0, limit - 1)}…`
}

/** 邮件正文里的空行压缩，避免 TG 消息被大段空白拉长 */
function normalizeBody(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const CODE_PATTERNS: RegExp[] = [
  /(?:验证码|校验码|确认码|动态码|动态密码|登录密码|口令|verification\s*code|security\s*code|one[-\s]?time\s*(?:code|password)|passcode|otp)[^0-9]{0,16}([0-9]{4,8})(?![0-9])/i,
  /(?<![0-9])([0-9]{4,8})[^0-9]{0,16}(?:验证码|校验码|verification\s*code|security\s*code)/i,
  /^\s*([0-9]{6})\s*$/m,
]

/** 从主题 + 摘要 + 正文前 2KB 里提取验证码；宁可漏报也不猜错 */
export function extractVerificationCode(
  ...sources: (string | null | undefined)[]
): string | null {
  const haystack = sources.filter(Boolean).join('\n').slice(0, 2500)
  if (!haystack) return null
  for (const pattern of CODE_PATTERNS) {
    const match = haystack.match(pattern)
    if (match?.[1]) return match[1]
  }
  return null
}

export function formatShortTime(
  ms: number,
  timezone: string,
  locale: Locale,
): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: timezone,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .format(new Date(ms))
      .replace(/\//g, '-')
  } catch {
    return new Date(ms).toISOString().slice(5, 16).replace('T', ' ')
  }
}

export function formatRemaining(
  expiresAt: number | null,
  locale: Locale,
): string {
  if (!expiresAt) return ''
  const t = getServerT(locale)
  const diff = expiresAt - Date.now()
  if (diff <= 0) return t('telegram:remaining.expired')
  const minutes = Math.ceil(diff / 60_000)
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    return rest > 0
      ? t('telegram:remaining.hoursMinutes', { hours, minutes: rest })
      : t('telegram:remaining.hours', { hours })
  }
  return t('telegram:remaining.minutes', { minutes })
}

export interface InboundNotificationInput {
  kind: 'permanent' | 'temp'
  mailboxAddress: string
  fromName: string | null
  fromAddress: string
  subject: string | null
  snippet: string | null
  receivedAt: number
  timezone: string
  code: string | null
  locale: Locale
}

export function renderInboundNotification(
  input: InboundNotificationInput,
): string {
  const t = getServerT(input.locale)
  const from = input.fromName
    ? `${input.fromName} <${input.fromAddress}>`
    : input.fromAddress
  const kind =
    input.kind === 'temp'
      ? t('telegram:kind.temp')
      : t('telegram:kind.permanent')
  const lines = [
    `<b>${escapeHtml(t('telegram:inbound.title', { kind }))}</b>`,
    `${escapeHtml(t('telegram:labels.to'))}${escapeHtml(t('telegram:labels.separator'))}<code>${escapeHtml(input.mailboxAddress)}</code>`,
    `${escapeHtml(t('telegram:labels.from'))}${escapeHtml(t('telegram:labels.separator'))}${escapeHtml(from)}`,
    `${escapeHtml(t('telegram:labels.subject'))}${escapeHtml(t('telegram:labels.separator'))}${escapeHtml(input.subject?.trim() || t('telegram:labels.noSubject'))}`,
  ]

  if (input.code) {
    lines.push(
      `${escapeHtml(t('telegram:labels.code'))}${escapeHtml(t('telegram:labels.separator'))}<b>${escapeHtml(input.code)}</b>`,
    )
  }

  const snippet = truncateText(normalizeBody(input.snippet ?? ''), 300)
  if (snippet) {
    lines.push('', escapeHtml(snippet))
  }

  lines.push(
    '',
    `<i>${escapeHtml(formatShortTime(input.receivedAt, input.timezone, input.locale))}</i>`,
  )
  return lines.join('\n')
}

export interface MessageDetailInput {
  mailboxAddress: string
  subject: string | null
  fromName: string | null
  fromAddress: string
  to: string[]
  receivedAt: number
  timezone: string
  body: string | null
  attachmentCount: number
  locale: Locale
}

export function renderMessageDetail(input: MessageDetailInput): string {
  const t = getServerT(input.locale)
  const from = input.fromName
    ? `${input.fromName} <${input.fromAddress}>`
    : input.fromAddress
  const head = [
    `<b>${escapeHtml(input.subject?.trim() || t('telegram:labels.noSubject'))}</b>`,
    `${escapeHtml(t('telegram:labels.from'))}${escapeHtml(t('telegram:labels.separator'))}${escapeHtml(from)}`,
    `${escapeHtml(t('telegram:labels.to'))}${escapeHtml(t('telegram:labels.separator'))}${escapeHtml(input.mailboxAddress)}`,
  ]
  if (input.to.length > 1) {
    head.push(
      `${escapeHtml(t('telegram:labels.otherRecipients'))}${escapeHtml(t('telegram:labels.separator'))}${escapeHtml(input.to.slice(1).join(', '))}`,
    )
  }
  head.push(
    `${escapeHtml(t('telegram:labels.time'))}${escapeHtml(t('telegram:labels.separator'))}${escapeHtml(formatShortTime(input.receivedAt, input.timezone, input.locale))}`,
  )
  if (input.attachmentCount > 0) {
    head.push(
      escapeHtml(
        t('telegram:labels.attachments', { count: input.attachmentCount }),
      ),
    )
  }

  const body = truncateText(normalizeBody(input.body ?? ''), 3200)
  const parts = [head.join('\n')]
  parts.push(
    body
      ? `\n${escapeHtml(body)}`
      : `\n<i>${escapeHtml(t('telegram:labels.emptyBody'))}</i>`,
  )
  return parts.join('\n')
}

export interface MailboxSummary {
  address: string
  kind: 'permanent' | 'temp'
  unreadCount: number
  expiresAt: number | null
  retained: boolean
}

export function renderMailboxList(
  items: MailboxSummary[],
  locale: Locale,
): string {
  const t = getServerT(locale)
  if (items.length === 0) {
    return `<b>${escapeHtml(t('telegram:inbox.title'))}</b>\n${escapeHtml(t('telegram:inbox.empty'))}`
  }

  const lines = [
    `<b>${escapeHtml(t('telegram:inbox.count', { count: items.length }))}</b>`,
  ]
  for (const item of items) {
    const badges: string[] = [
      item.kind === 'temp'
        ? t('telegram:kind.temp')
        : t('telegram:kind.permanent'),
    ]
    if (item.unreadCount > 0) {
      badges.push(t('telegram:inbox.unread', { count: item.unreadCount }))
    }
    if (item.kind === 'temp') {
      const remaining = item.retained
        ? t('telegram:inbox.retained')
        : formatRemaining(item.expiresAt, locale)
      if (remaining) badges.push(remaining)
    }
    lines.push(
      `• <code>${escapeHtml(item.address)}</code> · ${badges.map(escapeHtml).join(' · ')}`,
    )
  }
  return lines.join('\n')
}

export function renderInboxPreview(input: {
  address: string
  items: {
    subject: string | null
    fromAddress: string
    receivedAt: number
    isRead: boolean
  }[]
  timezone: string
  locale: Locale
}): string {
  const t = getServerT(input.locale)
  if (input.items.length === 0) {
    return `<b>${escapeHtml(input.address)}</b>\n${escapeHtml(t('telegram:preview.empty'))}`
  }
  const lines = [
    `<b>${escapeHtml(input.address)}</b> · ${escapeHtml(t('telegram:inbox.recently', { count: input.items.length }))}`,
  ]
  for (const item of input.items) {
    const dot = item.isRead ? '·' : '●'
    lines.push(
      `${dot} ${escapeHtml(item.subject?.trim() || t('telegram:labels.noSubject'))} — ${escapeHtml(item.fromAddress)} · ${escapeHtml(formatShortTime(item.receivedAt, input.timezone, input.locale))}`,
    )
  }
  return lines.join('\n')
}
