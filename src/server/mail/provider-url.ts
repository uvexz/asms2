import { AppError } from '#/server/errors'

/*
 * 服务商 API 基地址校验。管理员可填，但不能指向本机 / 内网：
 * 既防 SSRF，也防把已保存的 Key 发到内网探测点。
 *
 * 只做字面量校验（WHATWG URL 会把 2130706433、0x7f.1 这类写法规整成点分十进制）；
 * 解析到内网 IP 的公网域名（DNS rebinding）不在这里防，需要出口网络策略兜底。
 */

function isPrivateIpv4(a: number, b: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  )
}

/**
 * 把 IPv6 字面量解析成 8 个 16-bit 分组；非法输入返回 null。
 * 支持 `::` 压缩与末尾点分十进制 IPv4（如 `::ffff:127.0.0.1`），
 * 因为 WHATWG URL 会把部分写法压成 hex（如 `::7f00:1`），只认字符串前缀会漏判。
 */
function parseIpv6Groups(input: string): number[] | null {
  let host = input
  const tailV4 = host.match(/^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
  if (tailV4) {
    const octets = tailV4[2].split('.').map(Number)
    if (octets.some((n) => n < 0 || n > 255)) return null
    const hi = ((octets[0] << 8) | octets[1]).toString(16)
    const lo = ((octets[2] << 8) | octets[3]).toString(16)
    host = `${tailV4[1]}${hi}:${lo}`
  }

  const halves = host.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  let groups: string[]
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length
    if (missing < 1) return null
    groups = [...left, ...Array(missing).fill('0'), ...right]
  } else {
    if (left.length !== 8) return null
    groups = left
  }
  const nums = groups.map((part) =>
    /^[0-9a-f]{1,4}$/.test(part) ? Number.parseInt(part, 16) : NaN,
  )
  return nums.every((n) => Number.isInteger(n)) ? nums : null
}

function isPrivateIpv6(host: string): boolean {
  const g = parseIpv6Groups(host)
  // 带冒号但解析失败：按私有地址处理（fail closed），不放行进请求阶段
  if (!g) return true

  // ::/96：未指定地址(::)、回环(::1)与已废弃的 IPv4 兼容段(::127.0.0.1 → ::7f00:1 等)整段拒收
  if (g.slice(0, 6).every((n) => n === 0)) return true

  // ::ffff:0:0/96 IPv4-mapped：取末 32 位按 IPv4 私网规则判定
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) {
    return isPrivateIpv4(g[6] >> 8, g[6] & 0xff)
  }

  // 64:ff9b::/96 NAT64 公知前缀：嵌入的 IPv4 若为私网同样拒；64:ff9b:1::/48 本地转换段整段拒
  if (g[0] === 0x64 && g[1] === 0xff9b) {
    if (g[2] === 0x1) return true
    if (
      g[2] === 0 &&
      g[3] === 0 &&
      g[4] === 0 &&
      g[5] === 0 &&
      isPrivateIpv4(g[6] >> 8, g[6] & 0xff)
    ) {
      return true
    }
  }

  // 2002::/16 6to4：第 2、3 组是嵌入的 IPv4
  if (g[0] === 0x2002 && isPrivateIpv4(g[1] >> 8, g[1] & 0xff)) {
    return true
  }

  const first = g[0]
  return (
    (first & 0xfe00) === 0xfc00 || // fc00::/7 ULA
    (first & 0xffc0) === 0xfe80 || // fe80::/10 链路本地（fe80–febf，不只 fe80 开头）
    (first & 0xffc0) === 0xfec0 || // fec0::/10 站点本地
    (first & 0xff00) === 0xff00 // ff00::/8 组播
  )
}

export function isPrivateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true
  }

  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number)
    if ([a, b, c, d].some((n) => n > 255)) return true
    return isPrivateIpv4(a, b)
  }

  if (host.includes(':')) return isPrivateIpv6(host)
  return false
}

/** undefined = 不修改；空串 = 清空（用适配器默认地址）；其余必须是公网 https 地址 */
export function normalizeApiBaseUrl(
  value: string | null | undefined,
): string | null | undefined {
  if (value === undefined) return undefined
  const trimmed = value?.trim()
  if (!trimmed) return null

  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new AppError('validation_failed', 'API 基地址不是合法的 URL')
  }
  // 本地开发允许 http / 内网地址，方便接自建网关调试
  const isDev = process.env.NODE_ENV === 'development'
  if (!isDev && url.protocol !== 'https:') {
    throw new AppError('validation_failed', 'API 基地址必须使用 https')
  }
  if (url.username || url.password) {
    throw new AppError('validation_failed', 'API 基地址不能包含账号密码')
  }
  if (!isDev && isPrivateHost(url.hostname)) {
    throw new AppError('validation_failed', 'API 基地址不能指向本机或内网地址')
  }
  return url.toString().replace(/\/+$/, '')
}
