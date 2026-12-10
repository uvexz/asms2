import '#/server/env'

import { asc } from 'drizzle-orm'

import { db } from '#/db/client'
import { userLevel } from '#/db/schema'
import { getMeta, setMeta } from '#/server/settings'

export type UserLevel = typeof userLevel.$inferSelect

const LEVELS_VERSION_KEY = 'user_levels_version'
const CACHE_TTL = 10_000

export interface LevelsCache {
  levels: UserLevel[]
  defaultLevel: UserLevel | null
  version: string
  at: number
}

let cache: LevelsCache | null = null
let inflight: Promise<LevelsCache> | null = null
let epoch = 0

/**
 * 等级变更后调用：写版本号让其他实例在下一个 TTL 窗口内重载，
 * 同时立即清掉本实例缓存——收紧额度、关闭附件、收窄域名白名单这类
 * 降权动作不能在本实例留下最多 10 秒的旧能力窗口。
 */
export async function bumpLevelsVersion(): Promise<void> {
  await setMeta(LEVELS_VERSION_KEY, String(Date.now()))
  // 推进代际：正在途中的旧加载任务不会再回填缓存
  epoch += 1
  cache = null
  inflight = null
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

/**
 * 解析「用户当前所处的等级」：显式等级优先，找不到（未分配 / 等级已删）时回落默认等级。
 *
 * 能力解析、升级路径、自动升级三处必须用同一口径，否则「跟随默认等级」的用户
 * 会在不同链路里被当成不同等级处理。
 */
export function findLevel(
  levels: LevelsCache,
  levelId?: string | null,
): UserLevel | null {
  return (
    (levelId ? levels.levels.find((item) => item.id === levelId) : null) ??
    levels.defaultLevel
  )
}
