import { AppError } from '#/server/errors'
import { isPushChannelId } from '#/lib/push-channels'
import type { PushChannelId } from '#/lib/push-channels'

/** pushoo token 的最大长度：足够容纳企业微信/Webhook 组合串，又避免异常大输入 */
const MAX_TOKEN_LENGTH = 1024

/** 判断 IPv4 是否属于内网 / 回环 / 保留地址，避免用户用 Webhook 探测内网 */
function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.')
  if (parts.length !== 4) return false
  const nums = parts.map((part) => Number(part))
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false
  const [a, b] = nums
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  )
}

function isPrivateIpv6(host: string): boolean {
  const normalized = host.toLowerCase()
  if (normalized === '::' || normalized === '::1') return true
  const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped?.[1]) return isPrivateIpv4(mapped[1])
  // fc00::/7 唯一本地地址，fe80::/10 链路本地地址
  return (
    /^f[cd][0-9a-f]{0,2}:/.test(normalized) ||
    /^fe[89ab][0-9a-f]?:/.test(normalized)
  )
}

export function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host) return true
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true
  }
  if (host.includes(':')) return isPrivateIpv6(host)
  return isPrivateIpv4(host)
}

/** 只允许公网 http/https URL，并拒绝携带账号密码的 URL */
export function assertPublicHttpUrl(raw: string, label = 'Webhook 地址'): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new AppError('validation_failed', `${label}格式不正确`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('validation_failed', `${label}只支持 http/https`)
  }
  if (url.username || url.password) {
    throw new AppError('validation_failed', `${label}不能包含账号或密码`)
  }
  if (isBlockedHost(url.hostname)) {
    throw new AppError('validation_failed', `${label}不能指向本机或内网地址`)
  }
  return url
}

function requireParts(token: string, count: number, message: string) {
  const parts = token.split('#')
  if (
    parts.length < count ||
    parts.slice(0, count).some((part) => !part.trim())
  ) {
    throw new AppError('validation_failed', message)
  }
}

function hasControlOrWhitespace(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    if (code <= 0x20 || code === 0x7f || /\s/.test(char)) return true
  }
  return false
}

/**
 * 校验并规范化用户填写的 pushoo token。
 * 这里只做必要的格式约束与 SSRF 防护，具体平台是否可用交给 pushoo 与测试推送。
 */
export function normalizePushChannelToken(
  channel: PushChannelId,
  raw: string,
): string {
  const token = raw.trim()
  if (!token) {
    throw new AppError('validation_failed', '请填写 Token 或 Webhook 地址')
  }
  if (token.length > MAX_TOKEN_LENGTH) {
    throw new AppError('validation_failed', 'Token 长度超出限制')
  }
  if (hasControlOrWhitespace(token)) {
    throw new AppError('validation_failed', 'Token 不能包含空白或控制字符')
  }

  switch (channel) {
    case 'webhook':
      assertPublicHttpUrl(token)
      break
    case 'bark':
      if (/^https?:\/\//i.test(token))
        assertPublicHttpUrl(token, 'Bark 推送地址')
      break
    case 'ntfy':
      if (/^https?:\/\//i.test(token)) {
        assertPublicHttpUrl(token, 'ntfy 地址')
      } else if (!/^[A-Za-z0-9_-]{1,64}$/.test(token)) {
        throw new AppError(
          'validation_failed',
          'ntfy topic 只能包含字母、数字、下划线和连字符，自建实例请填完整 URL',
        )
      }
      break
    case 'discord':
      if (/^https?:\/\//i.test(token)) {
        assertPublicHttpUrl(token, 'Discord Webhook 地址')
      } else {
        requireParts(
          token,
          2,
          'Discord token 格式应为 id#token 或完整 Webhook URL',
        )
      }
      break
    case 'wecom':
      requireParts(token, 3, '企业微信 token 格式应为 企业ID#应用Secret#应用ID')
      break
    case 'wxpusher':
      requireParts(token, 2, 'WxPusher token 格式应为 appToken#topicId')
      break
    default:
      break
  }

  return token
}

export function parsePushChannelId(raw: string): PushChannelId {
  if (!isPushChannelId(raw)) {
    throw new AppError('validation_failed', '不支持的推送方式')
  }
  return raw
}

export { isPushChannelId }
