import type { Locale } from '#/i18n/config'
import { getServerT } from '#/i18n/server'
import {
  formatShortTime,
  normalizeBody,
  truncateText,
} from '#/server/mail/notification-text'

/**
 * pushoo 推送正文（Markdown）。
 * 不支持 Markdown 的平台由 pushoo 自动转纯文本，不支持标题的平台会把标题拼到首行。
 */

export interface InboundPushInput {
  kind: 'permanent' | 'temp' | 'agent'
  mailboxAddress: string
  fromName: string | null
  fromAddress: string
  subject: string | null
  snippet: string | null
  receivedAt: number
  timezone: string
  code: string | null
  locale: Locale
  /** 具体邮件的网页链接；为空时不追加跳转行 */
  linkUrl?: string
}

export interface RenderedPush {
  title: string
  content: string
}

export function renderInboundPush(input: InboundPushInput): RenderedPush {
  const t = getServerT(input.locale)
  const sep = t('telegram:labels.separator')
  const line = (
    label:
      | 'telegram:labels.to'
      | 'telegram:labels.from'
      | 'telegram:labels.subject'
      | 'telegram:labels.code'
      | 'telegram:labels.time',
    value: string,
  ) => `${t(label)}${sep}${value}`
  const kind =
    input.kind === 'temp'
      ? t('telegram:kind.temp')
      : input.kind === 'agent'
        ? t('telegram:kind.agent')
        : t('telegram:kind.permanent')
  const title = t('telegram:inbound.title', { kind })

  const from = input.fromName
    ? `${input.fromName} <${input.fromAddress}>`
    : input.fromAddress
  const lines = [
    line('telegram:labels.to', input.mailboxAddress),
    line('telegram:labels.from', from),
    line(
      'telegram:labels.subject',
      input.subject?.trim() || t('telegram:labels.noSubject'),
    ),
  ]

  if (input.code) {
    lines.push(line('telegram:labels.code', `**${input.code}**`))
  }

  const snippet = truncateText(
    normalizeBody(input.snippet ?? '').replace(/\s+/g, ' '),
    300,
  )
  if (snippet) lines.push('', snippet)

  lines.push(
    '',
    line(
      'telegram:labels.time',
      formatShortTime(input.receivedAt, input.timezone, input.locale),
    ),
  )

  if (input.linkUrl) {
    lines.push('', `[${t('telegram:commands.openInWeb')}](<${input.linkUrl}>)`)
  }

  return { title, content: lines.join('\n') }
}

export function renderPushTest(input: {
  siteName: string
  timezone: string
  locale: Locale
  receivedAt: number
}): RenderedPush {
  const t = getServerT(input.locale)
  const title = t('settings:push.testTitle', { site: input.siteName })
  const content = [
    t('settings:push.testContent', { site: input.siteName }),
    '',
    `${t('telegram:labels.time')}${t('telegram:labels.separator')}${formatShortTime(input.receivedAt, input.timezone, input.locale)}`,
  ].join('\n')
  return { title, content }
}
