import '#/server/env'

import { eq } from 'drizzle-orm'

import { db } from '#/db/client'
import { user, userLevel } from '#/db/schema'
import { AppError, logError } from '#/server/errors'
import { maybeAutoUpgrade } from '#/server/level-upgrade'
import { findLevel, getLevelsCache } from '#/server/levels-cache'
import type { UserLevel } from '#/server/levels-cache'
import { LEVEL_DEFAULTS } from '#/lib/limits'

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
 * - null / 空串 = 未配置 → `{ ok: true, ids: null }`（不限制）
 * - 合法字符串数组 → `{ ok: true, ids }`（仅限列表内域名；显式空数组 `'[]'` 是空名单 `ids: []`，拒绝全部域名）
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
  // 显式空数组必须保持空名单（拒绝全部域名），绝不能回落为「不限制」：
  // 删除域名把等级原有白名单清空后会写成 '[]'，若解析成 null 会把受限等级意外放宽到全部域名。
  // 管理员在编辑页主动清空白名单时前端/serializeDomainIds 会写入 null，仍表示「不限制」。
  if (parsed.length === 0) return { ok: true, ids: [] }

  const ids: string[] = []
  for (const value of parsed) {
    if (typeof value !== 'string') return { ok: false }
    const trimmed = value.trim()
    if (!trimmed) return { ok: false }
    ids.push(trimmed)
  }
  return { ok: true, ids: Array.from(new Set(ids)) }
}

/**
 * 从等级域名白名单 JSON 中剔除被删除的域名 id（删除域名清理等级引用专用纯函数）。
 * - 原本未配置（null / 空串）保持原值（不限制）；
 * - 未引用该域名或 JSON 非法/非数组时原样返回（损坏数据由解析层按空名单 fail-closed）；
 * - 剔除后返回 `JSON.stringify(next)`：若清空则得到 `'[]'`，由 parseDomainWhitelist 解析为空名单而非不限制。
 */
export function removeDomainFromWhitelistJson(
  raw: string | null,
  domainId: string,
): string | null {
  if (!raw) return raw
  try {
    const value = JSON.parse(raw) as unknown
    if (!Array.isArray(value)) return raw
    const next = value.filter((item) => item !== domainId)
    if (next.length === value.length) return raw
    return JSON.stringify(next)
  } catch {
    return raw
  }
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
  /** 用户的等级；未分配或等级被删时为 null（全部回落代码内默认值） */
  level: UserLevel | null
  permanentMailboxLimit: number
  tempCreatePerHour: number
  /** Agent 邮箱每小时创建数上限（小时桶限流） */
  agentCreatePerHour: number
  dailySendLimit: number
  /** 主邮箱前缀最短长度 */
  permanentPrefixMin: number
  /** 别名邮箱前缀最短长度 */
  tempPrefixMin: number
  /** 是否允许发信（别名邮箱还受站点 allowTempSend 限制） */
  allowSend: boolean
  /** 是否允许发送附件 */
  allowSendAttachments: boolean
  /** 是否允许接收附件 */
  allowAttachments: boolean
  /** null 表示不限制；否则仅可用列表内的域名 id 建邮箱 */
  permanentDomainIds: string[] | null
  tempDomainIds: string[] | null
  agentDomainIds: string[] | null
}

/**
 * 用户能力解析：个人覆盖值 > 等级值 > 代码内默认值。
 *
 * - 主邮箱数：user.mailboxLimit > level.permanentMailboxLimit（无等级时 5）
 * - 每日发件：user.sendLimit > level.dailySendLimit（无等级时 5）
 * - 别名邮箱每小时数：level.tempCreatePerHour（无个人覆盖字段，无等级时 20）
 * - 前缀最短长度：level.permanentPrefixMin / tempPrefixMin（无等级时 3 / 8）；
 *   最长长度固定 32 位，不随等级变化
 * - 发件与收发附件权限只看等级，无个人覆盖。
 *
 * 站点配置不再参与兜底：`site_settings` 里的同名配额列已废弃，
 * 管理员只通过等级调整这些能力。
 */
export async function resolveUserCapabilities(input: {
  levelId?: string | null
  mailboxLimit?: number | null
  sendLimit?: number | null
}): Promise<UserCapabilities> {
  const cache = await getLevelsCache()

  const level = findLevel(cache, input.levelId)

  return {
    level,
    permanentMailboxLimit:
      input.mailboxLimit ??
      level?.permanentMailboxLimit ??
      LEVEL_DEFAULTS.permanentMailboxLimit,
    dailySendLimit:
      input.sendLimit ?? level?.dailySendLimit ?? LEVEL_DEFAULTS.dailySendLimit,
    tempCreatePerHour:
      level?.tempCreatePerHour ?? LEVEL_DEFAULTS.tempCreatePerHour,
    agentCreatePerHour:
      level?.agentCreatePerHour ?? LEVEL_DEFAULTS.agentCreatePerHour,
    permanentPrefixMin:
      level?.permanentPrefixMin ?? LEVEL_DEFAULTS.permanentPrefixMin,
    tempPrefixMin: level?.tempPrefixMin ?? LEVEL_DEFAULTS.tempPrefixMin,
    allowSend: level?.allowSend ?? LEVEL_DEFAULTS.allowSend,
    allowSendAttachments:
      level?.allowSendAttachments ?? LEVEL_DEFAULTS.allowSendAttachments,
    allowAttachments: level?.allowAttachments ?? true,
    permanentDomainIds: resolveDomainIds(
      level?.permanentDomainIdsJson ?? null,
      'permanent_domain_ids_json',
    ),
    tempDomainIds: resolveDomainIds(
      level?.tempDomainIdsJson ?? null,
      'temp_domain_ids_json',
    ),
    agentDomainIds: resolveDomainIds(
      level?.agentDomainIdsJson ?? null,
      'agent_domain_ids_json',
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
  /** 升级到该等级相比当前可获得的提升，已格式化成可直接展示的文案 */
  benefits: string[]
  /** 该等级反而比当前更差的能力，升级前需要用户知情 */
  caveats: string[]
}

interface LevelChanges {
  benefits: string[]
  caveats: string[]
}

/** 数值型能力：变大算提升，变小算需要注意的降级 */
function pushNumericChange(
  out: LevelChanges,
  label: string,
  from: number,
  to: number,
  unit: string,
): void {
  if (to === from) return
  const line = `${label} ${from} → ${to} ${unit}`
  if (to > from) out.benefits.push(line)
  else out.caveats.push(line)
}

/** 限制型能力（前缀最短长度）：变小才更宽松，算提升 */
function pushLowerIsBetter(
  out: LevelChanges,
  label: string,
  from: number,
  to: number,
  unit: string,
): void {
  if (to === from) return
  const line = `${label} ${from} → ${to} ${unit}`
  if (to < from) out.benefits.push(line)
  else out.caveats.push(line)
}

/** 域名白名单：null = 不限；只有「放开限制 / 新增可用域名」才算提升 */
function pushDomainChange(
  out: LevelChanges,
  label: string,
  from: string[] | null,
  to: string[] | null,
): void {
  if (from === null && to === null) return
  if (to === null) {
    out.benefits.push(`${label}不再受限`)
    return
  }
  if (from === null) {
    out.caveats.push(`${label}限制为 ${to.length} 个`)
    return
  }
  const fromSet = new Set(from)
  const toSet = new Set(to)
  const added = to.filter((id) => !fromSet.has(id)).length
  const removed = from.filter((id) => !toSet.has(id)).length
  if (added > 0) out.benefits.push(`${label}新增 ${added} 个可用域名`)
  if (removed > 0) out.caveats.push(`${label}减少 ${removed} 个可用域名`)
}

/**
 * 目标等级相对「当前已生效能力」的差异。
 *
 * 基线用解析后的能力而不是当前等级的原始配置：个人覆盖值（邮箱数 / 发件数）
 * 会改变用户实际拿到的额度，按等级原始值比较会给出错误预期。
 */
function describeLevelChanges(
  from: UserCapabilities,
  to: UserLevel,
): LevelChanges {
  const out: LevelChanges = { benefits: [], caveats: [] }

  pushNumericChange(
    out,
    '主邮箱',
    from.permanentMailboxLimit,
    to.permanentMailboxLimit,
    '个',
  )
  pushNumericChange(
    out,
    '别名邮箱',
    from.tempCreatePerHour,
    to.tempCreatePerHour,
    '个/小时',
  )
  pushNumericChange(
    out,
    'Agent 邮箱',
    from.agentCreatePerHour,
    to.agentCreatePerHour,
    '个/小时',
  )
  pushNumericChange(
    out,
    '每日发件',
    from.dailySendLimit,
    to.dailySendLimit,
    '封/天',
  )
  pushLowerIsBetter(
    out,
    '主邮箱前缀最短',
    from.permanentPrefixMin,
    to.permanentPrefixMin,
    '位',
  )
  pushLowerIsBetter(
    out,
    '别名邮箱前缀最短',
    from.tempPrefixMin,
    to.tempPrefixMin,
    '位',
  )

  if (!from.allowSend && to.allowSend) out.benefits.push('新增发信权限')
  if (from.allowSend && !to.allowSend) out.caveats.push('不再允许发信')
  if (!from.allowSendAttachments && to.allowSendAttachments) {
    out.benefits.push('新增附件发送')
  }
  if (from.allowSendAttachments && !to.allowSendAttachments) {
    out.caveats.push('不再支持发送附件')
  }
  if (!from.allowAttachments && to.allowAttachments) {
    out.benefits.push('新增附件接收')
  }
  if (from.allowAttachments && !to.allowAttachments) {
    out.caveats.push('不再接收附件')
  }

  const permanent = parseDomainWhitelist(to.permanentDomainIdsJson)
  const temp = parseDomainWhitelist(to.tempDomainIdsJson)
  const agent = parseDomainWhitelist(to.agentDomainIdsJson)
  // 白名单损坏按「不可用任何域名」处理，与执行侧口径一致
  pushDomainChange(
    out,
    '主域名',
    from.permanentDomainIds,
    permanent.ok ? permanent.ids : [],
  )
  pushDomainChange(out, '别名域名', from.tempDomainIds, temp.ok ? temp.ids : [])
  pushDomainChange(
    out,
    'Agent 域名',
    from.agentDomainIds,
    agent.ok ? agent.ids : [],
  )

  return out
}

/**
 * 高于当前等级（sortOrder 更大）的等级列表，供个人设置页展示升级路径。
 *
 * 当前等级按能力解析同一口径确定：未分配 / 等级已删除时能力层已回落到默认等级，
 * 所以这里直接用 `current.level`，否则「跟随默认等级」的用户会把默认等级本身当成可升级项。
 */
export async function listUpgradePaths(
  current: UserCapabilities,
): Promise<UpgradePath[]> {
  const cache = await getLevelsCache()
  const currentLevel = current.level
  const currentOrder = currentLevel?.sortOrder ?? -1
  return cache.levels
    .filter(
      (item) => item.sortOrder > currentOrder && item.id !== currentLevel?.id,
    )
    .map((item) => {
      const changes = describeLevelChanges(current, item)
      return {
        id: item.id,
        name: item.name,
        description: item.description,
        upgradeHint: item.upgradeHint,
        benefits: changes.benefits,
        caveats: changes.caveats,
      }
    })
}

/** 管理端按 id 取等级，找不到抛 404 */
export async function getLevelOrThrow(id: string): Promise<UserLevel> {
  const row = (
    await db.select().from(userLevel).where(eq(userLevel.id, id)).limit(1)
  ).at(0)
  if (!row) throw new AppError('not_found', '等级不存在', 404)
  return row
}
