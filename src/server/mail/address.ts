import { PREFIX_MAX_LENGTH } from '#/lib/limits'
import { AppError } from '#/server/errors'
import type { SiteSettings } from '#/server/settings'

/**
 * 系统保留字：防止普通用户注册出看起来像官方的地址。
 * 保留前缀收到的邮件会统一转投同域名的 admin@；管理员可注册保留前缀。
 */
export const DEFAULT_RESERVED_WORDS = [
  // RFC 2142 必备角色
  'postmaster',
  'abuse',
  'hostmaster',
  'webmaster',
  'security',
  'noc',
  'phishing',
  'spam',
  // 职能信箱
  'admin',
  'administrator',
  'info',
  'contact',
  'support',
  'help',
  'billing',
  'legal',
  'privacy',
  'feedback',
  'sales',
  'marketing',
  'press',
  'hr',
  'jobs',
  'careers',
  'compliance',
  // 机器 / 服务信箱
  'noreply',
  'no-reply',
  'bounce',
  'bounces',
  'mailer-daemon',
  'mailer',
  'daemon',
  'dsn',
  'dmarc',
  // 系统与协议角色
  'root',
  'system',
  'operator',
  'postfix',
  'exim',
  'mail',
  'smtp',
  'imap',
  'pop',
  'pop3',
  'ftp',
  'www',
  'news',
  'usenet',
  'uucp',
]

const LOCAL_PART_RE = /^[a-z0-9]+$/
/** Agent 邮箱固定 agent- 前缀（6 位），后接 1–26 位小写字母或数字，总长 ≤32。 */
export const AGENT_LOCAL_PART_PREFIX = 'agent-'
const AGENT_LOCAL_PART_RE = /^agent-[a-z0-9]+$/
export const AGENT_LOCAL_PART_MIN_LENGTH = AGENT_LOCAL_PART_PREFIX.length + 1

export function getReservedWords(settings: SiteSettings): string[] {
  if (!settings.reservedWordsJson) return DEFAULT_RESERVED_WORDS
  try {
    const parsed = JSON.parse(settings.reservedWordsJson)
    return Array.isArray(parsed)
      ? [
          ...DEFAULT_RESERVED_WORDS,
          ...parsed
            .map((word) => String(word).trim().toLowerCase())
            .filter(Boolean),
        ]
      : DEFAULT_RESERVED_WORDS
  } catch {
    return DEFAULT_RESERVED_WORDS
  }
}

export function isReservedLocalPart(
  localPart: string,
  settings: SiteSettings,
): boolean {
  return getReservedWords(settings).includes(localPart.toLowerCase())
}

export function validateLocalPart(
  input: string,
  kind: 'permanent' | 'temp' | 'agent',
  settings: SiteSettings,
  options: { minLength: number; allowReserved?: boolean },
): string {
  const localPart = input.trim().toLowerCase()
  if (kind === 'agent') {
    if (
      localPart.length > PREFIX_MAX_LENGTH ||
      !AGENT_LOCAL_PART_RE.test(localPart)
    ) {
      throw new AppError(
        'validation_failed',
        'Agent 邮箱前缀必须为 agent- 后接 1–26 位小写字母或数字',
      )
    }
    if (!options.allowReserved && isReservedLocalPart(localPart, settings)) {
      throw new AppError('validation_failed', '该前缀为系统保留字')
    }
    return localPart
  }
  // 最短长度由账号等级决定；最长长度全站固定 32 位
  const min = options.minLength
  const max = PREFIX_MAX_LENGTH

  if (localPart.length < min) {
    throw new AppError(
      'validation_failed',
      `前缀至少 ${min} 位${kind === 'temp' ? '（别名邮箱）' : ''}`,
    )
  }
  if (localPart.length > max) {
    throw new AppError('validation_failed', `前缀最多 ${max} 位`)
  }
  if (!LOCAL_PART_RE.test(localPart)) {
    throw new AppError('validation_failed', '前缀只能包含小写字母和数字')
  }
  if (!options.allowReserved && isReservedLocalPart(localPart, settings)) {
    throw new AppError('validation_failed', '该前缀为系统保留字')
  }
  return localPart
}

/**
 * RFC 1123 域名逐 label 校验（与 Go Agent `ValidHostname` 规则一致）：
 * 拒绝连续点、标签首尾连字符，TLD 支持纯字母或 xn-- punycode。
 */
export function isValidMailHostname(raw: string): boolean {
  const h = raw.trim().toLowerCase().replace(/\.$/, '')
  if (h.length < 3 || h.length > 253) return false
  const labels = h.split('.')
  if (labels.length < 2) return false
  for (const label of labels) {
    if (label.length < 1 || label.length > 63) return false
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label)) return false
  }
  const tld = labels[labels.length - 1]
  if (tld.startsWith('xn--')) return tld.length >= 5
  return tld.length >= 2 && /^[a-z]+$/.test(tld)
}
