import '#/server/env'

import { eq } from 'drizzle-orm'

import { db } from '#/db/client'
import { appMeta, siteSettings } from '#/db/schema'
import { parseStoredEmailDomains } from '#/lib/email-domain'
import { AppError } from '#/server/errors'
import { isSseEnabled } from '#/server/events/config'

export type SiteSettings = typeof siteSettings.$inferSelect

const CACHE_TTL = 10_000
/** app_meta 里的站点配置版本键；每次写站点配置都 bump，供其他实例检测变化 */
const SETTINGS_VERSION_KEY = 'site_settings_version'

let cache: { value: SiteSettings; version: string; at: number } | null = null
let inflight: Promise<SiteSettings> | null = null
let epoch = 0

async function loadSiteSettings(): Promise<SiteSettings> {
  let row = (
    await db
      .select()
      .from(siteSettings)
      .where(eq(siteSettings.id, 'default'))
      .limit(1)
  ).at(0)

  if (!row) {
    await db
      .insert(siteSettings)
      .values({ id: 'default' })
      .onConflictDoNothing()
    row = (
      await db
        .select()
        .from(siteSettings)
        .where(eq(siteSettings.id, 'default'))
        .limit(1)
    ).at(0)
  }

  // 建表/并发异常时这里仍可能读不到；显式失败好过把 undefined 当配置往下传。
  if (!row) {
    throw new AppError('internal', '站点配置初始化失败', 500)
  }
  return row
}

/**
 * 单行站点配置；不存在时惰性建默认行，避免额外的 seed 步骤。
 *
 * 跨实例一致性（审计 M1）：进程内 10s TTL 之外，每个 TTL 窗口还会读一次
 * `app_meta.site_settings_version`（单行主键查询，成本极低）。其他实例写配置时
 * bump 该版本号，本实例检测到变化就重载——否则管理员关闭注册 / 开启邮箱验证后，
 * 其他实例最多 10 秒仍用旧值，`emailVerificationRequired` 这类权限开关会有可利用窗口。
 * 这与 `getAuth()` 的 `auth_config_version` 是同一套做法。
 */
export async function getSiteSettings(force = false): Promise<SiteSettings> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL) {
    return cache.value
  }
  if (!force && inflight) return inflight

  if (force) {
    epoch += 1
    cache = null
    inflight = null
  }

  const taskEpoch = epoch
  const task = (async () => {
    // 先读版本号：与缓存一致就只刷新时间戳，不必整行重载
    const version = (await getMeta(SETTINGS_VERSION_KEY)) ?? '0'
    // TTL 已过期就重新读整行，不因版本号没变而无限期沿用旧值：
    // 版本 bump 与配置写入不是同一事务，漏 bump（手工改库、进程中断）
    // 会让安全开关永远停在旧值。单行查询成本可以接受。
    const row = await loadSiteSettings()
    // 只有当前代际未被 force/失效推进时才回填缓存，防止慢请求覆盖新配置
    if (taskEpoch === epoch) {
      cache = { value: row, version, at: Date.now() }
    }
    return row
  })()
  inflight = task
  try {
    return await task
  } finally {
    if (inflight === task) inflight = null
  }
}

/** 写站点配置后调用：让其他实例在下一个 TTL 窗口（≤10s）内重载 */
export async function bumpSiteSettingsVersion(): Promise<void> {
  await setMeta(SETTINGS_VERSION_KEY, String(Date.now()))
}

/**
 * 站点开启「必须验证邮箱」时，未验证账号不得使用收发、API Key、Telegram 等业务能力。
 * 这里只看数据库里的 emailVerified 与站点开关，不依赖请求上下文，
 * 供 API Key 鉴权、Telegram 机器人等非浏览器入口复用。
 */
export async function isEmailVerificationSatisfied(
  emailVerified: boolean | null | undefined,
): Promise<boolean> {
  if (emailVerified) return true
  const settings = await getSiteSettings()
  return !settings.emailVerificationRequired
}

/**
 * 注册邮箱域名白名单策略。
 *
 * 读取时即时归一：数据库里即使存着历史脏数据（大小写、带 @、重复）也按
 * 归一后的结果参与匹配，不让脏配置变成「放行一切」或「全部拒绝」。
 * 开启但没有可用域名时**不**放开限制（fail closed），由注册钩子拒绝。
 */
export async function getRegistrationDomainPolicy(): Promise<{
  enabled: boolean
  domains: string[]
}> {
  const settings = await getSiteSettings()
  return {
    enabled: settings.emailDomainWhitelistEnabled,
    domains: parseStoredEmailDomains(settings.emailDomainWhitelistJson),
  }
}

/** 对外公开的站点信息，绝不包含密钥类字段 */
export async function getPublicSiteConfig() {
  const s = await getSiteSettings()
  return {
    siteName: s.siteName,
    siteDescription: s.siteDescription,
    logoUrl: s.logoUrl,
    faviconUrl: s.faviconUrl,
    contactEmail: s.contactEmail,
    footerText: s.footerText,
    announcementMarkdown: s.announcementMarkdown,
    registrationEnabled: s.registrationEnabled,
    // 前缀长度按账号等级解析（见 levels.ts），公开配置不再下发
    allowTempSend: s.allowTempSend,
    allowUserDomainChoice: s.allowUserDomainChoice,
    tempTtlMinutes: s.tempTtlMinutes,
    trashRetentionDays: s.trashRetentionDays,
    orphanRetentionDays: s.orphanRetentionDays,
    deletedMailboxRetentionDays: s.deletedMailboxRetentionDays,
    sseEnabled: isSseEnabled(),
  }
}

export async function getMeta(key: string): Promise<string | null> {
  const row = (
    await db.select().from(appMeta).where(eq(appMeta.key, key)).limit(1)
  ).at(0)
  return row?.value ?? null
}

export async function setMeta(key: string, value: string): Promise<void> {
  await db
    .insert(appMeta)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: appMeta.key,
      set: { value, updatedAt: new Date() },
    })
}

/** 第三方登录配置变更后自增，getAuth 检测到变化会重建实例 */
export async function bumpAuthConfigVersion(): Promise<void> {
  await setMeta('auth_config_version', String(Date.now()))
}

export async function getAuthConfigVersion(): Promise<string> {
  return (await getMeta('auth_config_version')) ?? '0'
}
