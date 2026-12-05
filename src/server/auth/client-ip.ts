import '#/server/env'

/**
 * 客户端 IP 解析配置：Better Auth 的按 IP 限流与本站审计日志共用同一份，
 * 避免「限流按可信链解析、审计按首个 X-Forwarded-For」造成两套 IP 口径。
 *
 * 背景（审计 H5）：Better Auth 在 `trustedProxies` 为空时只接受**单个 IP** 的
 * 转发头，遇到 CDN 常见的多值链（`client, cdn-edge`）会放弃解析并返回 null，
 * 限流随之退化成 `no-trusted-ip|<path>` 的**全站共享桶**。配合本站
 * `/sign-in/email` 10 次/分钟的规则，单个攻击者即可让全站用户无法登录。
 *
 * 因此生产部署必须配置 TRUSTED_PROXIES：Better Auth 会从右往左跳过可信跳数，
 * 取第一个不可信地址作为客户端 IP——同时解决多值链与客户端伪造两个问题。
 */

/** 读取转发头的顺序；CDN 场景可改成 cf-connecting-ip / eo-connecting-ip */
function ipAddressHeaders(): string[] {
  const configured = (process.env.CLIENT_IP_HEADERS ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
  return configured.length > 0 ? configured : ['x-forwarded-for']
}

/** 可信反向代理 / CDN 回源网段（单 IP 或 CIDR，逗号分隔） */
function trustedProxies(): string[] {
  return (process.env.TRUSTED_PROXIES ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

/**
 * 传给 `betterAuth({ advanced: { ipAddress } })` 与 `getIP()` 的同一份配置。
 * 未配置 TRUSTED_PROXIES 时保持 Better Auth 默认行为（只认单值转发头）。
 */
export function ipAddressOptions(): {
  ipAddressHeaders: string[]
  trustedProxies?: string[]
} {
  const proxies = trustedProxies()
  return {
    ipAddressHeaders: ipAddressHeaders(),
    ...(proxies.length > 0 ? { trustedProxies: proxies } : {}),
  }
}
