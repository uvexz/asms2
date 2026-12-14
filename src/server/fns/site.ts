import { createServerFn } from '@tanstack/react-start'

import { getPublicLoginConfig } from '#/server/auth/public-providers'
import { getFreshSession } from '#/server/auth/guards'
import { isBootstrapAdminCandidate } from '#/server/auth'
import { createPowChallenge } from '#/server/auth/pow'
import { findLevel, getLevelsCache } from '#/server/levels'
import { getPublicSiteConfig, getSiteSettings } from '#/server/settings'
import { getServerLocale } from '#/i18n/server'

export const getPublicSiteFn = createServerFn({ method: 'GET' }).handler(
  async () => getPublicSiteConfig(),
)

/** 当前请求的语言：cookie 优先，其次 Accept-Language，最后默认 */
export const getLocaleFn = createServerFn({ method: 'GET' }).handler(async () =>
  getServerLocale(),
)

export const getPublicLoginConfigFn = createServerFn({
  method: 'GET',
}).handler(async () => getPublicLoginConfig())

/**
 * 签发一道工作量证明题目；站点关闭人机校验时返回 null。
 * 用 POST：每次都是新题，不能被浏览器或中间层缓存。
 */
export const getPowChallengeFn = createServerFn({ method: 'POST' }).handler(
  async () => {
    const settings = await getSiteSettings()
    if (!settings.captchaEnabled) return null
    return createPowChallenge()
  },
)

export const getSessionFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    const settings = await getSiteSettings().catch(() => null)
    // 不走 cookieCache:验证/封禁/降权要立刻反映到路由守卫上
    const session = await getFreshSession().catch(() => null)
    if (!session?.user) return null
    if ((session.user as { banned?: boolean | null }).banned) return null
    // 侧栏等级标签要跟着会话走：等级名取自进程内缓存（10s TTL），不额外查库。
    // 找不到显式等级时与能力解析同一口径回落默认等级；缓存故障只让标签消失，
    // 不能连带把会话弄丢（否则整站会当成未登录）。
    const levelId =
      (session.user as { levelId?: string | null }).levelId ?? null
    const level = await getLevelsCache()
      .then((cache) => findLevel(cache, levelId))
      .catch(() => null)
    return {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      image: session.user.image ?? null,
      role: (session.user as { role?: string | null }).role ?? 'user',
      levelId: level?.id ?? null,
      levelName: level?.name ?? null,
      emailVerified: Boolean(
        (session.user as { emailVerified?: boolean }).emailVerified,
      ),
      emailVerificationRequired: settings?.emailVerificationRequired ?? false,
      // 未强制验证时，引导管理员候选仍需要一封验证邮件才能提权
      canVerifyEmail:
        Boolean(settings?.emailVerificationRequired) ||
        isBootstrapAdminCandidate(session.user.email),
      mailboxLimit:
        (session.user as { mailboxLimit?: number | null }).mailboxLimit ?? null,
      sendLimit:
        (session.user as { sendLimit?: number | null }).sendLimit ?? null,
    }
  },
)
