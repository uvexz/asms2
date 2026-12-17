import type { Locale } from '#/i18n/config'

/** 通知文案共用的纯文本处理：Telegram 与 pushoo 推送都从这里取。 */

export function truncateText(value: string, limit: number): string {
  if (value.length <= limit) return value
  return `${value.slice(0, limit - 1)}…`
}

/** 邮件正文里的空行压缩，避免通知消息被大段空白拉长 */
export function normalizeBody(value: string): string {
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
