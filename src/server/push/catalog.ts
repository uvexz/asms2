import { AppError } from '#/server/errors'
import { isPushChannelId } from '#/lib/push-channels'
import { isPrivateHost } from '#/server/mail/provider-url'
import type { PushChannelId } from '#/lib/push-channels'

/** pushoo token 的最大长度：足够容纳企业微信/Webhook 组合串，又避免异常大输入 */
const MAX_TOKEN_LENGTH = 1024

/**
 * 拦截本机、内网、链路本地与特殊 IPv6 段，避免用户用 Webhook/Bark/ntfy 探测内网。
 * 复用 provider-url 的完整 IPv6 分组解析：WHATWG URL 会把 ::ffff:127.0.0.1 归一成
 * 十六进制压缩形式 ::ffff:7f00:1，自写正则无法可靠识别，还会漏掉 fec0::/10、
 * ff00::/8、嵌入私网 IPv4 的 NAT64(64:ff9b::/96) 与 6to4(2002::/16)。
 */
export function isBlockedHost(hostname: string): boolean {
  if (!hostname || isPrivateHost(hostname)) return true
  // isPrivateHost 已覆盖主要 IPv4 私网段；额外拦截组播与保留段（224.0.0.0/3）
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const parts = host.split('.')
  if (parts.length === 4) {
    const nums = parts.map((part) =>
      /^\d{1,3}$/.test(part) ? Number(part) : NaN,
    )
    if (nums.every((n) => Number.isInteger(n) && n <= 255) && nums[0] >= 224) {
      return true
    }
  }
  return false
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
