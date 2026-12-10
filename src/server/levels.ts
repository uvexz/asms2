import '#/server/env'

import { eq } from 'drizzle-orm'

import { db } from '#/db/client'
import { user, userLevel } from '#/db/schema'
import { AppError, logError } from '#/server/errors'
import { maybeAutoUpgrade } from '#/server/level-upgrade'
import { findLevel, getLevelsCache } from '#/server/levels-cache'
import type { UserLevel } from '#/server/levels-cache'
import { getSiteSettings } from '#/server/settings'

// 缓存与等级查找拆在 levels-cache：level-upgrade 也要用它们，
// 放在这里会形成 levels ⇄ level-upgrade 的循环依赖。
export {
  bumpLevelsVersion,
  findLevel,
  getLevelsCache,
} from '#/server/levels-cache'
export type { LevelsCache, UserLevel } from '#/server/levels-cache'

/**
 * 解析等级域名白名单 JSON。
 *
 * - null / 空串 / 空数组 = 未配置 → `{ ok: true, ids: null }`（不限制）
 * - 合法字符串数组 → `{ ok: true, ids }`（仅限列表内域名）
 * - JSON 非法、不是数组、含非字符串或空串元素 = 配置损坏 → `{ ok: false }`
 *
 * 损坏必须与「未配置」区分开：调用方对损坏一律按空名单（拒绝全部域名）处理，
 * 绝不能回落成「不限制」，否则一条脏数据就能放开整个域名面。
 */
export type DomainWhitelistParse =
  { ok: true; ids: string[] | null } | { ok: false }

export function parseDomainWhitelist(raw: string | null): DomainWhitelistParse {
  if (!raw) return { ok: true, ids: null }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false }
  }
  if (!Array.isArray(parsed)) return { ok: false }
  // 显式空数组按「未配置」处理，与管理端写入时把空数组归一成 null 保持一致
  if (parsed.length === 0) return { ok: true, ids: null }

  const ids: string[] = []
  for (const value of parsed) {
    if (typeof value !== 'string') return { ok: false }
    const trimmed = value.trim()
    if (!trimmed) return { ok: false }
    ids.push(trimmed)
  }
  return { ok: true, ids: Array.from(new Set(ids)) }
}

/** 能力解析用：损坏的白名单按空名单（拒绝全部域名）处理，并记录日志 */
function resolveDomainIds(raw: string | null, field: string): string[] | null {
  const parsed = parseDomainWhitelist(raw)
  if (parsed.ok) return parsed.ids
  logError(
    '[asms2] level domain whitelist is corrupted:',
    new Error(`${field} 不是合法的域名 id 数组，已按空名单处理`),
  )
  return []
}

export interface UserCapabilities {
  /** 用户的等级；未分配或等级被删时为 null（全部回落站点兜底） */
  level: UserLevel | null
  permanentMailboxLimit: number
  tempCreatePerHour: number
  dailySendLimit: number
  allowAttachments: boolean
  /** null 表示不限制；否则仅可用列表内的域名 id 建邮箱 */
  permanentDomainIds: string[] | null
  tempDomainIds: string[] | null
}

/**
 * 用户能力解析：个人覆盖值 > 等级值 > 站点兜底值。
 *
 * - 长期邮箱数：user.mailboxLimit > level.permanentMailboxLimit > site.defaultMailboxLimit
 * - 每日发件：user.sendLimit > level.dailySendLimit > site.defaultDailySendLimit
 * - 临时每小时数：level.tempCreatePerHour > site.defaultTempCreatePerHour（无个人覆盖字段）
 * - 附件与域名白名单只看等级，无个人覆盖。
 */
export async function resolveUserCapabilities(input: {
  levelId?: string | null
  mailboxLimit?: number | null
  sendLimit?: number | null
}): Promise<UserCapabilities> {
  const [cache, settings] = await Promise.all([
    getLevelsCache(),
    getSiteSettings(),
  ])

  const level = findLevel(cache, input.levelId)

  return {
    level,
    permanentMailboxLimit:
      input.mailboxLimit ??
      level?.permanentMailboxLimit ??
      settings.defaultMailboxLimit,
    dailySendLimit:
      input.sendLimit ??
      level?.dailySendLimit ??
      settings.defaultDailySendLimit,
    tempCreatePerHour:
      level?.tempCreatePerHour ?? settings.defaultTempCreatePerHour,
    allowAttachments: level?.allowAttachments ?? true,
    permanentDomainIds: resolveDomainIds(
      level?.permanentDomainIdsJson ?? null,
      'permanent_domain_ids_json',
    ),
    tempDomainIds: resolveDomainIds(
      level?.tempDomainIdsJson ?? null,
      'temp_domain_ids_json',
    ),
  }
}

/**
 * 按用户 id 从数据库解析能力。
 *
 * 配额与权限一律以数据库为准，不信任调用方传入的会话字段：
 * Telegram 等非浏览器入口手工拼装 SessionUser 时漏传 levelId，
 * 会让额度回落到默认等级（低等级用户绕过限额 / 高等级用户被误拒）。
 *
 * 同时承担自动升级的兜底触发：到期就地升级后再解析，
 * 因此即便外部 cron 没跑，用户下一次操作也会拿到新等级的能力。
 */
export async function resolveUserCapabilitiesById(
  userId: string,
): Promise<UserCapabilities> {
  const row = (
    await db
      .select({
        levelId: user.levelId,
        mailboxLimit: user.mailboxLimit,
        sendLimit: user.sendLimit,
        levelSince: user.levelSince,
        createdAt: user.createdAt,
      })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1)
  ).at(0)
  if (!row) throw new AppError('unauthorized', '账号不存在', 401)

  const cache = await getLevelsCache()
  const upgraded = await maybeAutoUpgrade({ userId, row, cache })
  return resolveUserCapabilities(upgraded ?? row)
}

/** 默认等级 id；注册钩子注入用。没有默认等级时返回 null（不注入，回落兜底） */
export async function getDefaultLevelId(): Promise<string | null> {
  const { defaultLevel } = await getLevelsCache()
  return defaultLevel?.id ?? null
}

export interface UpgradePath {
  id: string
  name: string
  description: string | null
  upgradeHint: string | null
}

/**
 * 高于当前等级（sortOrder 更大）的等级列表，供个人设置页展示升级路径。
 *
 * 当前等级按能力解析同一口径确定：传入 id 找不到（未分配 / 等级已删）时回落默认等级，
 * 否则「跟随默认等级」的用户会把默认等级本身当成可升级项展示出来。
 */
export async function listUpgradePaths(
  currentLevelId?: string | null,
): Promise<UpgradePath[]> {
  const cache = await getLevelsCache()
  const current = findLevel(cache, currentLevelId)
  const currentOrder = current?.sortOrder ?? -1
  return cache.levels
    .filter((item) => item.sortOrder > currentOrder && item.id !== current?.id)
    .map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      upgradeHint: item.upgradeHint,
    }))
}

/** 管理端按 id 取等级，找不到抛 404 */
export async function getLevelOrThrow(id: string): Promise<UserLevel> {
  const row = (
    await db.select().from(userLevel).where(eq(userLevel.id, id)).limit(1)
  ).at(0)
  if (!row) throw new AppError('not_found', '等级不存在', 404)
  return row
}
