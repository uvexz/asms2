import {
  getRequestHeader,
  getRequestHeaders,
} from '@tanstack/react-start/server'
import { getIP } from 'better-auth/api'

import { AppError } from '#/server/errors'
import { isEmailVerificationSatisfied } from '#/server/settings'

import { ipAddressOptions } from './client-ip'
import { getAuth } from './index'

export interface SessionUser {
  id: string
  email: string
  name: string
  image?: string | null
  role?: string | null
  banned?: boolean | null
  emailVerified?: boolean | null
  mailboxLimit?: number | null
  sendLimit?: number | null
  levelId?: string | null
}

/**
 * 从数据库读取当前最新会话（Better Auth 全局已禁用 cookieCache）。
 *
 * impersonate 会话一律当作未登录：admin 插件的 `/admin/impersonate-user` 能给目标
 * 用户造一个真实 session，而本站的守卫只读 `session.user`，放行等于让管理员以任意
 * 用户身份读写其全部邮件。权限面已在 `auth/index.ts` 清零，这里兜住存量会话与
 * 直接改库两种情况。
 */
export async function getFreshSession() {
  const auth = await getAuth()
  const session = await auth.api.getSession({
    headers: getRequestHeaders(),
    query: { disableCookieCache: true },
  })
  const impersonatedBy = (
    session?.session as { impersonatedBy?: string | null } | undefined
  )?.impersonatedBy
  if (impersonatedBy) return null
  return session
}

export async function requireUser(): Promise<SessionUser> {
  // 面板服务端函数每次都走 DB 校验：封禁、降权、密码重置后旧 cookie 必须立即失效。
  const session = await getFreshSession().catch(() => null)
  if (!session?.user) {
    throw new AppError('unauthorized', '请先登录', 401)
  }
  const user = session.user as unknown as SessionUser
  if (user.banned) {
    throw new AppError('forbidden', '账号已被停用', 403)
  }
  return user
}

/**
 * 业务入口用这个：站点要求邮箱验证时，未验证账号一律 403。
 * 前端路由的 beforeLoad 跳转只是体验层，真正的拦截必须在服务端。
 */
export async function requireVerifiedUser(): Promise<SessionUser> {
  const user = await requireUser()
  if (await isEmailVerificationSatisfied(user.emailVerified)) return user

  throw new AppError('forbidden', '请先完成邮箱验证', 403)
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser()
  if (user.role !== 'admin') {
    throw new AppError('forbidden', '需要管理员权限', 403)
  }
  // 与 requireVerifiedUser 同一口径：站点开启邮箱验证后，未验证的管理员同样拦下。
  // /admin 路由的 beforeLoad 只挡前端渲染，真正的拦截必须在服务端。
  if (!(await isEmailVerificationSatisfied(user.emailVerified))) {
    throw new AppError('forbidden', '请先完成邮箱验证', 403)
  }
  return user
}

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

/**
 * 校验当前会话账号的登录密码。
 *
 * 走 better-auth 的 server-only 端点 `/verify-password`，而不是自己取 hash 比对：
 * 哈希算法与参数由 better-auth 维护，另写一份等于把「改密码后旧密码是否还能用」
 * 这类口径分叉成两套。密码错误时端点抛错，这里统一收敛成 false。
 */
export async function verifyCurrentPassword(
  password: string,
): Promise<boolean> {
  const auth = await getAuth()
  try {
    const result = await auth.api.verifyPassword({
      body: { password },
      headers: getRequestHeaders(),
    })
    return result.status === true
  } catch {
    return false
  }
}
