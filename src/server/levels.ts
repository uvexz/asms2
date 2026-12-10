import '#/server/env'

import { asc, eq } from 'drizzle-orm'

import { db } from '#/db/client'
import { userLevel } from '#/db/schema'
import { AppError } from '#/server/errors'
import { getMeta, getSiteSettings, setMeta } from '#/server/settings'

export type UserLevel = typeof userLevel.$inferSelect

const LEVELS_VERSION_KEY = 'user_levels_version'
const CACHE_TTL = 10_000

interface LevelsCache {
  levels: UserLevel[]
  defaultLevel: UserLevel | null
  version: string
  at: number
}

let cache: LevelsCache | null = null
let inflight: Promise<LevelsCache> | null = null
let epoch = 0

/** 等级变更后调用：让其他实例在下一个 TTL 窗口内重载 */
export async function bumpLevelsVersion(): Promise<void> {
  await setMeta(LEVELS_VERSION_KEY, String(Date.now()))
}

async function loadCache(): Promise<LevelsCache> {
  const version = (await getMeta(LEVELS_VERSION_KEY)) ?? '0'
  const levels = await db
    .select()
    .from(userLevel)
    .orderBy(asc(userLevel.sortOrder), asc(userLevel.name))
  const defaultLevel = levels.find((level) => level.isDefault) ?? null
  return { levels, defaultLevel, version, at: Date.now() }
}

/**
 * 等级列表缓存：进程内 10s TTL，并结合 app_meta 版本号做跨实例失效。
 * 与站点配置同一套做法——管理员改等级后，其他实例最迟一个 TTL 窗口内生效。
 */
export async function getLevelsCache(force = false): Promise<LevelsCache> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL) return cache
  if (!force && inflight) return inflight
  if (force) {
    epoch += 1
    cache = null
    inflight = null
  }

  const taskEpoch = epoch
  const task = (async () => {
    const version = (await getMeta(LEVELS_VERSION_KEY)) ?? '0'
    if (!force && cache && cache.version === version) {
      cache.at = Date.now()
      return cache
    }
    const loaded = await loadCache()
    if (taskEpoch === epoch) cache = loaded
    return loaded
  })()
  inflight = task
  try {
    return await task
  } finally {
    if (inflight === task) inflight = null
  }
}

/** 解析 JSON 白名单：null / 空 / 非法数据一律视为「不限制」 */
function parseDomainIds(raw: string | null): string[] | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    const ids = parsed
      .filter((value): value is string => typeof value === 'string' && !!value)
      .map((value) => value.trim())
    return ids.length > 0 ? Array.from(new Set(ids)) : null
  } catch {
    return null
  }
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
export async function resolveUserCapabilities(user: {
  levelId?: string | null
  mailboxLimit?: number | null
  sendLimit?: number | null
}): Promise<UserCapabilities> {
  const [{ levels, defaultLevel }, settings] = await Promise.all([
    getLevelsCache(),
    getSiteSettings(),
  ])

  const level =
    (user.levelId ? levels.find((item) => item.id === user.levelId) : null) ??
    defaultLevel

  return {
    level,
    permanentMailboxLimit:
      user.mailboxLimit ??
      level?.permanentMailboxLimit ??
      settings.defaultMailboxLimit,
    dailySendLimit:
      user.sendLimit ?? level?.dailySendLimit ?? settings.defaultDailySendLimit,
    tempCreatePerHour:
      level?.tempCreatePerHour ?? settings.defaultTempCreatePerHour,
    allowAttachments: level?.allowAttachments ?? true,
    permanentDomainIds: parseDomainIds(level?.permanentDomainIdsJson ?? null),
    tempDomainIds: parseDomainIds(level?.tempDomainIdsJson ?? null),
  }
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

/** 高于当前等级（sortOrder 更大）的等级列表，供个人设置页展示升级路径 */
export async function listUpgradePaths(
  currentLevelId?: string | null,
): Promise<UpgradePath[]> {
  const { levels } = await getLevelsCache()
  const current = currentLevelId
    ? levels.find((item) => item.id === currentLevelId)
    : null
  const currentOrder = current?.sortOrder ?? -1
  return levels
    .filter((item) => item.sortOrder > currentOrder && item.id !== currentLevelId)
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
