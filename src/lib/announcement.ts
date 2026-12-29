/** 全站公告正文最大字符数（Markdown 源码） */
export const MAX_ANNOUNCEMENT_CHARS = 10_000

/** 本地浏览器关闭记录：同一内容在 24 小时内不再自动展示 */
export const ANNOUNCEMENT_DISMISS_STORAGE_KEY =
  'asms2:site-announcement-dismissal'
export const ANNOUNCEMENT_DISMISS_DURATION_MS = 24 * 60 * 60 * 1000

export interface AnnouncementDismissalRecord {
  fingerprint: string
  until: number
}

function fnv1a(value: string, seed: number): string {
  let hash = seed
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

/** 以去首尾空白后的 Markdown 作为同一公告的身份标识。 */
export function announcementFingerprint(markdown: string): string {
  const normalized = markdown.trim()
  return [
    normalized.length,
    fnv1a(normalized, 0x811c9dc5),
    fnv1a(normalized, 0x9e3779b9),
  ].join('-')
}

export function serializeAnnouncementDismissal(
  markdown: string,
  now = Date.now(),
): string {
  return JSON.stringify({
    fingerprint: announcementFingerprint(markdown),
    until: now + ANNOUNCEMENT_DISMISS_DURATION_MS,
  })
}

export function parseAnnouncementDismissal(
  raw: string | null,
): AnnouncementDismissalRecord | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const record = parsed as Record<string, unknown>
    if (
      typeof record.fingerprint !== 'string' ||
      typeof record.until !== 'number' ||
      !Number.isFinite(record.until)
    ) {
      return null
    }
    return { fingerprint: record.fingerprint, until: record.until }
  } catch {
    return null
  }
}

/** 返回仍在生效期内的同一公告关闭记录；不存在、已过期或内容已变时返回 null。 */
export function getActiveAnnouncementDismissal(
  markdown: string,
  raw: string | null,
  now = Date.now(),
): AnnouncementDismissalRecord | null {
  const record = parseAnnouncementDismissal(raw)
  if (!record) return null
  return record.fingerprint === announcementFingerprint(markdown) &&
    record.until > now
    ? record
    : null
}

export function isAnnouncementDismissed(
  markdown: string,
  raw: string | null,
  now = Date.now(),
): boolean {
  return getActiveAnnouncementDismissal(markdown, raw, now) !== null
}
