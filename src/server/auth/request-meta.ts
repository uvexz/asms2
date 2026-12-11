import {
  getRequestHeader,
  getRequestHeaders,
} from '@tanstack/react-start/server'
import { getIP } from 'better-auth/api'

import { ipAddressOptions } from './client-ip'

/**
 * 请求来源信息（IP / User-Agent）。
 *
 * 单独成文件而不是留在 `guards.ts`：用户活动日志需要在 auth hook 与业务 service
 * 里写入来源信息，而 `guards.ts` 依赖 `auth/index.ts`，反向 import 会形成环。
 * `guards.ts` 继续再导出这两个函数，调用方无需改 import。
 */

/**
 * 审计日志里的客户端 IP。与 Better Auth 的限流口径保持一致：
 * 复用同一个 `getIP()` 与同一份可信代理配置，而不是直接取首个 X-Forwarded-For
 * （后者可被客户端伪造，且在多值链下会记成 CDN 边缘 IP）。
 */
export function clientIp(): string | undefined {
  try {
    return (
      getIP(getRequestHeaders(), {
        advanced: { ipAddress: ipAddressOptions() },
      }) ?? undefined
    )
  } catch {
    return undefined
  }
}

export function userAgent(): string | undefined {
  try {
    return getRequestHeader('user-agent')?.slice(0, 200) ?? undefined
  } catch {
    return undefined
  }
}
