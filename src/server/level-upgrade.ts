import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import {
  auditLog,
  levelUpgradeCode,
  levelUpgradeRedemption,
  rateLimit,
  user,
} from '#/db/schema'
import { AppError, isUniqueConstraintError, logError } from '#/server/errors'
import { recordUserActivity } from '#/server/activity'
import { findLevel, getLevelsCache } from '#/server/levels-cache'
import type { LevelsCache, UserLevel } from '#/server/levels-cache'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

/** 去掉易混淆字符（I/O/0/1），32 个字符 × 16 位 ≈ 80bit 熵 */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 16
const codePart = customAlphabet(CODE_ALPHABET, CODE_LENGTH)

const DAY_MS = 86_400_000

/** 兑换接口限流：按用户固定窗口，防止遍历升级码 */
const REDEEM_WINDOW_MS = 10 * 60 * 1000
const REDEEM_MAX_ATTEMPTS = 10

/** 单轮 sweep 最多处理的用户数，剩余留给下一分钟 */
const AUTO_UPGRADE_BATCH = 200

export function generateUpgradeCode(): string {
  return codePart()
}

/** 用户输入可能带空格、连字符、小写；统一成存储形态 */
export function normalizeUpgradeCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '')
}

/** 展示用分段：ABCD-EFGH-IJKL-MNOP */
export function formatUpgradeCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1-')
}

export interface UserLevelRow {
  levelId: string | null
  levelSince: Date | null
  createdAt: Date
}

interface AutoUpgradePlan {
  target: UserLevel
  /** 到期时刻（毫秒时间戳） */
  at: number
}

/**
 * 计算某用户当前等级下的自动升级计划；未配置、目标非法或目标不高于当前等级时返回 null。
 *
 * 目标必须严格高于当前等级（sortOrder 更大）：否则 A→B、B→A 两级互相指向会形成
 * 循环，用户每隔 N 天在两个等级之间来回跳。配置端与执行端都做这道校验。
 */
function autoUpgradePlan(
  cache: LevelsCache,
  row: UserLevelRow,
): AutoUpgradePlan | null {
  const current = findLevel(cache, row.levelId)
  if (!current) return null

  const days = current.autoUpgradeAfterDays
  const targetId = current.autoUpgradeLevelId
  if (!targetId || !days || days <= 0) return null

  const target = cache.levels.find((item) => item.id === targetId)
  if (!target || target.id === current.id) return null
  if (target.sortOrder <= current.sortOrder) return null

  const since = (row.levelSince ?? row.createdAt).getTime()
  if (!Number.isFinite(since)) return null

  return { target, at: since + days * DAY_MS }
}

/** 到期且配置有效时返回目标等级，否则 null */
export function planAutoUpgrade(
  cache: LevelsCache,
  row: UserLevelRow,
  now = Date.now(),
): UserLevel | null {
  const plan = autoUpgradePlan(cache, row)
  if (!plan || now < plan.at) return null
  return plan.target
}

/** 展示用：当前等级配置了自动升级时返回目标与到期时刻 */
export function describeAutoUpgrade(
  cache: LevelsCache,
  row: UserLevelRow,
): { targetId: string; targetName: string; at: number } | null {
  const plan = autoUpgradePlan(cache, row)
  if (!plan) return null
  return {
    targetId: plan.target.id,
    targetName: plan.target.name,
    at: plan.at,
  }
}

/**
 * 条件改级：只有当用户仍处于 expectedLevelId 时才写入，并同时重置 level_since。
 *
 * 「读—判—写」之间存在并发窗口（自动升级、升级码、管理员改级可能同时命中同一用户），
 * 用 WHERE 守卫让后到的一方直接失败，由调用方决定放弃还是重试。
 */
export async function applyLevelChange(params: {
  userId: string
  expectedLevelId: string | null
  toLevelId: string
  now?: Date
}): Promise<boolean> {
  const now = params.now ?? new Date()
  const changed = await db
    .update(user)
    .set({ levelId: params.toLevelId, levelSince: now, updatedAt: now })
    .where(
      and(
        eq(user.id, params.userId),
        params.expectedLevelId
          ? eq(user.levelId, params.expectedLevelId)
          : isNull(user.levelId),
      ),
    )
    .returning({ id: user.id })
  return changed.length > 0
}

async function recordLevelChange(params: {
  actorUserId: string | null
  actorRole: string
  action: string
  userId: string
  meta: Record<string, unknown>
  now: Date
}): Promise<void> {
  await db
    .insert(auditLog)
    .values({
      id: idPart(),
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: params.action,
      targetType: 'user',
      targetId: params.userId,
      metaJson: JSON.stringify(params.meta).slice(0, 5000),
      createdAt: params.now,
    })
    .catch((error: unknown) => {
      // 台账写失败不能回滚已经生效的等级变更
      logError('[asms2] level change audit failed:', error)
    })
}

export async function readUserLevelRow(
  userId: string,
): Promise<UserLevelRow | null> {
  const row = (
    await db
      .select({
        levelId: user.levelId,
        levelSince: user.levelSince,
        createdAt: user.createdAt,
      })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1)
  ).at(0)
  return row ?? null
}

/** 个人设置页展示用：当前等级配置了自动升级时返回目标与到期时刻 */
export async function getAutoUpgradeStatus(
  userId: string,
): Promise<{ targetName: string; at: number } | null> {
  const [row, cache] = await Promise.all([
    readUserLevelRow(userId),
    getLevelsCache(),
  ])
  if (!row) return null
  const plan = describeAutoUpgrade(cache, row)
  return plan ? { targetName: plan.targetName, at: plan.at } : null
}

/**
 * 能力解析时的兜底检查：满足条件就地升级并返回新行，否则返回 null（不产生任何写操作）。
 *
 * 未到期时这里只是纯内存判断（等级来自缓存），不额外查库；
 * 只有真正到期才会写一次 user 行，因此放在请求路径上没有额外负担。
 */
export async function maybeAutoUpgrade(params: {
  userId: string
  row: UserLevelRow
  cache: LevelsCache
  now?: number
}): Promise<UserLevelRow | null> {
  const now = params.now ?? Date.now()
  const target = planAutoUpgrade(params.cache, params.row, now)
  if (!target) return null

  const at = new Date(now)
  const changed = await applyLevelChange({
    userId: params.userId,
    expectedLevelId: params.row.levelId,
    toLevelId: target.id,
    now: at,
  })
  if (!changed) return null

  await recordLevelChange({
    actorUserId: null,
    actorRole: 'system',
    action: 'level.auto_upgrade',
    userId: params.userId,
    meta: {
      from: params.row.levelId,
      to: target.id,
      trigger: 'capability',
    },
    now: at,
  })

  return { ...params.row, levelId: target.id, levelSince: at }
}

/**
 * 定时批量自动升级（挂在每分钟 sweep 上）。
 *
 * 按「配置了自动升级的等级」逐个查到期用户：显式挂在该等级的用户，
 * 以及 level_id 为空但实际跟随默认等级的用户，都会命中。
 */
export async function runAutoUpgradeSweep(
  cache: LevelsCache,
  now = Date.now(),
  limit = AUTO_UPGRADE_BATCH,
): Promise<number> {
  let upgraded = 0

  for (const level of cache.levels) {
    const days = level.autoUpgradeAfterDays
    const targetId = level.autoUpgradeLevelId
    if (!targetId || !days || days <= 0) continue

    const target = cache.levels.find((item) => item.id === targetId)
    if (!target || target.id === level.id) continue
    if (target.sortOrder <= level.sortOrder) continue

    const cutoff = Math.floor((now - days * DAY_MS) / 1000)
    const levelCondition = level.isDefault
      ? or(isNull(user.levelId), eq(user.levelId, level.id))
      : eq(user.levelId, level.id)

    const candidates = await db
      .select({
        id: user.id,
        levelId: user.levelId,
        levelSince: user.levelSince,
        createdAt: user.createdAt,
      })
      .from(user)
      .where(
        and(
          levelCondition,
          sql`coalesce(${user.levelSince}, ${user.createdAt}) <= ${cutoff}`,
        ),
      )
      .limit(limit)

    for (const row of candidates) {
      const at = new Date(now)
      const changed = await applyLevelChange({
        userId: row.id,
        expectedLevelId: row.levelId,
        toLevelId: target.id,
        now: at,
      })
      if (!changed) continue
      upgraded += 1
      await recordLevelChange({
        actorUserId: null,
        actorRole: 'system',
        action: 'level.auto_upgrade',
        userId: row.id,
        meta: { from: row.levelId, to: target.id, trigger: 'sweep' },
        now: at,
      })
    }
  }

  return upgraded
}

/* ------------------------------------------------------------------ 升级码 */

async function assertRedeemRateLimit(
  userId: string,
  now: number,
): Promise<void> {
  const key = `upgrade-code:${userId}`
  const windowStart = now - REDEEM_WINDOW_MS

  // 固定窗口计数：窗口外重置为 1，窗口内累加且不刷新窗口起点
  await db.run(sql`
    insert into rate_limit (id, key, count, last_request)
    values (${key}, ${key}, 1, ${now})
    on conflict (key) do update set
      count = case when rate_limit.last_request < ${windowStart} then 1 else rate_limit.count + 1 end,
      last_request = case when rate_limit.last_request < ${windowStart} then ${now} else rate_limit.last_request end
  `)

  const row = (
    await db
      .select({ count: rateLimit.count })
      .from(rateLimit)
      .where(eq(rateLimit.key, key))
      .limit(1)
  ).at(0)
  if ((row?.count ?? 0) > REDEEM_MAX_ATTEMPTS) {
    throw new AppError('rate_limited', '尝试次数过多，请 10 分钟后再试', 429)
  }
}

export interface RedeemResult {
  levelId: string
  levelName: string
  fromLevelId: string | null
}

/**
 * 用户兑换升级码。
 *
 * 判定顺序：限流 → 码存在 → 启用 → 时间窗 → 次数 → 目标等级有效 → 高于当前等级
 * → 写入兑换记录（唯一索引保证每人每码一次）→ 条件递增次数 → 条件改级。
 *
 * 并发口径：次数与改级都带 WHERE 守卫，抢不到的一方做补偿回滚（删记录 + 归还次数），
 * 因此「超额兑换」「同一用户并发兑换」「改级撞车」都不会留下半成品。
 */
export async function redeemUpgradeCode(params: {
  userId: string
  code: string
  cache: LevelsCache
  now?: Date
}): Promise<RedeemResult> {
  const now = params.now ?? new Date()
  const code = normalizeUpgradeCode(params.code)
  if (!code || code.length > 64) {
    throw new AppError('validation_failed', '请输入升级码')
  }

  await assertRedeemRateLimit(params.userId, now.getTime())

  const row = (
    await db
      .select()
      .from(levelUpgradeCode)
      .where(eq(levelUpgradeCode.code, code))
      .limit(1)
  ).at(0)
  if (!row) throw new AppError('not_found', '升级码不存在', 404)
  if (!row.enabled) throw new AppError('conflict', '升级码已停用', 409)
  if (row.startsAt && now < row.startsAt) {
    throw new AppError('conflict', '升级码尚未生效', 409)
  }
  if (row.endsAt && now >= row.endsAt) {
    throw new AppError('conflict', '升级码已过期', 409)
  }
  if (row.maxUses !== null && row.usedCount >= row.maxUses) {
    throw new AppError('conflict', '升级码已被用完', 409)
  }

  const target = params.cache.levels.find((item) => item.id === row.levelId)
  if (!target) {
    throw new AppError('conflict', '升级码对应的等级已不存在', 409)
  }

  const userRow = await readUserLevelRow(params.userId)
  if (!userRow) throw new AppError('unauthorized', '账号不存在', 401)

  const current = findLevel(params.cache, userRow.levelId)
  if (current?.id === target.id) {
    throw new AppError('conflict', '你已经是该等级，无需兑换', 409)
  }
  if (current && current.sortOrder >= target.sortOrder) {
    throw new AppError(
      'conflict',
      '当前等级不低于该升级码对应等级，无法使用',
      409,
    )
  }

  const redemptionId = idPart()
  try {
    await db.insert(levelUpgradeRedemption).values({
      id: redemptionId,
      codeId: row.id,
      userId: params.userId,
      fromLevelId: userRow.levelId,
      toLevelId: target.id,
      createdAt: now,
    })
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new AppError('conflict', '你已经使用过该升级码', 409)
    }
    throw error
  }

  const deleteRedemption = () =>
    db
      .delete(levelUpgradeRedemption)
      .where(eq(levelUpgradeRedemption.id, redemptionId))

  /** 只有真的扣过次数才归还，避免把别人的名额扣掉 */
  const refundUse = () =>
    db
      .update(levelUpgradeCode)
      .set({
        usedCount: sql`case when ${levelUpgradeCode.usedCount} > 0 then ${levelUpgradeCode.usedCount} - 1 else 0 end`,
        updatedAt: now,
      })
      .where(eq(levelUpgradeCode.id, row.id))

  const consumed = await db
    .update(levelUpgradeCode)
    .set({
      usedCount: sql`${levelUpgradeCode.usedCount} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        eq(levelUpgradeCode.id, row.id),
        eq(levelUpgradeCode.enabled, true),
        row.maxUses === null
          ? undefined
          : sql`${levelUpgradeCode.usedCount} < ${row.maxUses}`,
        row.startsAt
          ? sql`${levelUpgradeCode.startsAt} <= ${Math.floor(now.getTime() / 1000)}`
          : undefined,
        row.endsAt
          ? sql`${levelUpgradeCode.endsAt} > ${Math.floor(now.getTime() / 1000)}`
          : undefined,
      ),
    )
    .returning({ id: levelUpgradeCode.id })

  if (consumed.length === 0) {
    await deleteRedemption()
    throw new AppError('conflict', '升级码已被用完或已失效', 409)
  }

  const changed = await applyLevelChange({
    userId: params.userId,
    expectedLevelId: userRow.levelId,
    toLevelId: target.id,
    now,
  })
  if (!changed) {
    await db.batch([deleteRedemption(), refundUse()] as never)
    throw new AppError('conflict', '等级已变更，请重新兑换', 409)
  }

  await recordLevelChange({
    actorUserId: params.userId,
    actorRole: 'user',
    action: 'level.redeem_code',
    userId: params.userId,
    meta: { codeId: row.id, from: userRow.levelId, to: target.id },
    now,
  })

  await recordUserActivity(
    params.userId,
    'upgrade.redeem',
    { levelId: target.id, levelName: target.name },
    { createdAt: now },
  )

  return {
    levelId: target.id,
    levelName: target.name,
    fromLevelId: userRow.levelId,
  }
}
