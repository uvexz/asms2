/** 取第一个 `<id@host>` 形式的 Message-ID */
export function firstMessageId(
  value: string | null | undefined,
): string | null {
  const match = value?.match(/<[^<>\s]+>/)
  return match ? match[0].slice(0, 190) : null
}

export function normalizeMessageId(
  value: string | null | undefined,
): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  return firstMessageId(trimmed) ?? firstMessageId(`<${trimmed}>`)
}

export function lowerKeys(
  headers: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  )
}

/**
 * 会话键 = 会话根邮件的 Message-ID：References 首项 → In-Reply-To → 自身 Message-ID。
 * 三者都没有时退回「发件人|去掉 Re/Fwd 的主题」。headers 的 key 须为小写。
 */
export function threadKeyFor(
  subject: string | null | undefined,
  from: string,
  headers: Record<string, string>,
): string {
  const root =
    firstMessageId(headers['references']) ??
    firstMessageId(headers['in-reply-to']) ??
    normalizeMessageId(headers['message-id'])
  if (root) return root
  const normalized = (subject ?? '')
    .replace(/^((re|fw|fwd|回复|转发)\s*[:：]\s*)+/gi, '')
    .trim()
    .toLowerCase()
  return `${from.toLowerCase()}|${normalized}`.slice(0, 190)
}
