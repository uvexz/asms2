import { createServerFn } from '@tanstack/react-start'
import { asc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '#/db/client'
import { levelUpgradeCode, user, userLevel } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { AppError, attempt } from '#/server/errors'
import {
  bumpLevelsVersion,
  getLevelOrThrow,
  parseDomainWhitelist,
} from '#/server/levels'

import { audit, idPart } from './shared'

const domainIdsSchema = z
  .array(z.string().min(1))
  .max(200)
  .nullable()
  .optional()

const levelInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  description: z.string().max(200).nullable().optional(),
  permanentMailboxLimit: z.number().int().min(0).max(100),
  tempCreatePerHour: z.number().int().min(0).max(1000),
  dailySendLimit: z.number().int().min(0).max(10000),
  // 与文档一致：长期至少 3 位、临时至少 8 位；二者都不能超过 prefixMax
  permanentPrefixMin: z.number().int().min(3).max(32),
  tempPrefixMin: z.number().int().min(8).max(32),
  /** 长期与临时邮箱共用的前缀最长长度 */
  prefixMax: z.number().int().min(8).max(32),
  /** 新账号发信冷却；0 = 不限制 */
  newAccountSendCooldownHours: z.number().int().min(0).max(720),
  /** null / 空数组 = 不限制域名 */
  permanentDomainIds: domainIdsSchema,
  tempDomainIds: domainIdsSchema,
  allowAttachments: z.boolean(),
  sortOrder: z.number().int().min(-1000).max(1000),
  upgradeHint: z.string().max(200).nullable().optional(),
  /** 自动升级目标等级；与 autoUpgradeAfterDays 必须同时给或同时为空 */
  autoUpgradeLevelId: z.string().nullable().optional(),
  autoUpgradeAfterDays: z.number().int().min(1).max(3650).nullable().optional(),
})

/**
 * 校验自动升级配置，返回可落库的两个字段。
 *
 * 目标等级必须存在、不能是自己、且 sortOrder 严格更大：
 * 否则两级互相指向会让用户在两者之间无限来回升级。
 */
async function resolveAutoUpgrade(params: {
  selfId?: string
  sortOrder: number
  levelId: string | null | undefined
  days: number | null | undefined
}): Promise<{ levelId: string | null; days: number | null }> {
  const levelId = params.levelId ?? null
  const days = params.days ?? null

  if (days === null) {
    if (levelId) {
      throw new AppError('validation_failed', '请填写自动升级天数')
    }
    return { levelId: null, days: null }
  }
  if (!levelId) {
    throw new AppError('validation_failed', '请选择自动升级的目标等级')
  }
  if (params.selfId && levelId === params.selfId) {
    throw new AppError('validation_failed', '自动升级目标不能是等级自身')
  }

  const target = await getLevelOrThrow(levelId).catch(() => null)
  if (!target) {
    throw new AppError('not_found', '自动升级目标等级不存在', 404)
  }
  if (target.sortOrder <= params.sortOrder) {
    throw new AppError('validation_failed', '自动升级目标必须是排序更高的等级')
  }
  return { levelId, days }
}

/** null / 空数组统一存 null，避免 "[]" 与 null 两种「不限制」表示 */
function serializeDomainIds(ids: string[] | null | undefined): string | null {
  if (!ids || ids.length === 0) return null
  return JSON.stringify(Array.from(new Set(ids)))
}

/**
 * 最短长度大于最长长度时任何前缀都建不出来，必须在保存时拦住。
 * 两个最短长度共用同一个 `prefixMax`。
 */
function assertPrefixRange(
  permanentPrefixMin: number,
  tempPrefixMin: number,
  prefixMax: number,
): void {
  if (Math.max(permanentPrefixMin, tempPrefixMin) > prefixMax) {
    throw new AppError(
      'validation_failed',
      `前缀最短长度不能大于最长长度（当前 ${prefixMax} 位）`,
    )
  }
}

export const adminListLevelsFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      await requireAdmin()
      const rows = await db
        .select()
        .from(userLevel)
        .orderBy(asc(userLevel.sortOrder), asc(userLevel.name))

      // 每等级被多少用户占用，供删除保护与展示
      const counts = await db
        .select({
          levelId: user.levelId,
          count: sql<number>`count(*)`,
        })
        .from(user)
        .groupBy(user.levelId)
      const countByLevel = new Map<string, number>()
      let unassigned = 0
      for (const row of counts) {
        const count = Number(row.count)
        if (row.levelId) countByLevel.set(row.levelId, count)
        // 未分配等级的用户实际跟随默认等级，必须计入默认等级人数
        else unassigned += count
      }
      const nameById = new Map(rows.map((row) => [row.id, row.name]))

      return rows.map((row) => {
        const permanent = parseDomainWhitelist(row.permanentDomainIdsJson)
        const temp = parseDomainWhitelist(row.tempDomainIdsJson)
        const autoTarget = row.autoUpgradeLevelId
          ? nameById.get(row.autoUpgradeLevelId)
          : undefined
        return {
          id: row.id,
          name: row.name,
          description: row.description,
          permanentMailboxLimit: row.permanentMailboxLimit,
          tempCreatePerHour: row.tempCreatePerHour,
          dailySendLimit: row.dailySendLimit,
          permanentPrefixMin: row.permanentPrefixMin,
          tempPrefixMin: row.tempPrefixMin,
          prefixMax: row.prefixMax,
          newAccountSendCooldownHours: row.newAccountSendCooldownHours,
          // 损坏的白名单按空数组返回：与执行侧「拒绝全部域名」一致，编辑保存即修复
          permanentDomainIds: permanent.ok ? permanent.ids : [],
          tempDomainIds: temp.ok ? temp.ids : [],
          permanentDomainIdsCorrupted: !permanent.ok,
          tempDomainIdsCorrupted: !temp.ok,
          allowAttachments: row.allowAttachments,
          isDefault: row.isDefault,
          sortOrder: row.sortOrder,
          upgradeHint: row.upgradeHint,
          autoUpgradeLevelId: row.autoUpgradeLevelId,
          autoUpgradeAfterDays: row.autoUpgradeAfterDays,
          /** 目标等级已不存在时为 null：执行侧会跳过自动升级 */
          autoUpgradeLevelName: autoTarget ?? null,
          userCount:
            (countByLevel.get(row.id) ?? 0) + (row.isDefault ? unassigned : 0),
        }
      })
    }),
)

export const adminCreateLevelFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => levelInputSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const exists = await db
        .select({ id: userLevel.id })
        .from(userLevel)
        .where(eq(userLevel.name, data.name))
        .limit(1)
      if (exists.length > 0) {
        throw new AppError('conflict', '同名等级已存在', 409)
      }

      const id = idPart()
      const now = new Date()
      const autoUpgrade = await resolveAutoUpgrade({
        sortOrder: data.sortOrder,
        levelId: data.autoUpgradeLevelId,
        days: data.autoUpgradeAfterDays,
      })
      assertPrefixRange(
        data.permanentPrefixMin,
        data.tempPrefixMin,
        data.prefixMax,
      )
      await db.insert(userLevel).values({
        id,
        name: data.name,
        description: data.description ?? null,
        permanentMailboxLimit: data.permanentMailboxLimit,
        tempCreatePerHour: data.tempCreatePerHour,
        dailySendLimit: data.dailySendLimit,
        permanentPrefixMin: data.permanentPrefixMin,
        tempPrefixMin: data.tempPrefixMin,
        prefixMax: data.prefixMax,
        newAccountSendCooldownHours: data.newAccountSendCooldownHours,
        permanentDomainIdsJson: serializeDomainIds(data.permanentDomainIds),
        tempDomainIdsJson: serializeDomainIds(data.tempDomainIds),
        allowAttachments: data.allowAttachments,
        isDefault: false,
        sortOrder: data.sortOrder,
        upgradeHint: data.upgradeHint ?? null,
        autoUpgradeLevelId: autoUpgrade.levelId,
        autoUpgradeAfterDays: autoUpgrade.days,
        createdAt: now,
        updatedAt: now,
      })

      await bumpLevelsVersion()
      await audit(actor.id, 'level.create', 'user_level', id, {
        name: data.name,
      })
      return { id }
    }),
  )

export const adminUpdateLevelFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    levelInputSchema.extend({ id: z.string() }).parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const { id, ...patch } = data
      await getLevelOrThrow(id)

      const conflict = await db
        .select({ id: userLevel.id })
        .from(userLevel)
        .where(
          sql`${userLevel.name} = ${patch.name} and ${userLevel.id} <> ${id}`,
        )
        .limit(1)
      if (conflict.length > 0) {
        throw new AppError('conflict', '同名等级已存在', 409)
      }

      const autoUpgrade = await resolveAutoUpgrade({
        selfId: id,
        sortOrder: patch.sortOrder,
        levelId: patch.autoUpgradeLevelId,
        days: patch.autoUpgradeAfterDays,
      })
      assertPrefixRange(
        patch.permanentPrefixMin,
        patch.tempPrefixMin,
        patch.prefixMax,
      )

      await db
        .update(userLevel)
        .set({
          name: patch.name,
          description: patch.description ?? null,
          permanentMailboxLimit: patch.permanentMailboxLimit,
          tempCreatePerHour: patch.tempCreatePerHour,
          dailySendLimit: patch.dailySendLimit,
          permanentPrefixMin: patch.permanentPrefixMin,
          tempPrefixMin: patch.tempPrefixMin,
          prefixMax: patch.prefixMax,
          newAccountSendCooldownHours: patch.newAccountSendCooldownHours,
          permanentDomainIdsJson: serializeDomainIds(patch.permanentDomainIds),
          tempDomainIdsJson: serializeDomainIds(patch.tempDomainIds),
          allowAttachments: patch.allowAttachments,
          sortOrder: patch.sortOrder,
          upgradeHint: patch.upgradeHint ?? null,
          autoUpgradeLevelId: autoUpgrade.levelId,
          autoUpgradeAfterDays: autoUpgrade.days,
          updatedAt: new Date(),
        })
        .where(eq(userLevel.id, id))

      await bumpLevelsVersion()
      await audit(actor.id, 'level.update', 'user_level', id, {
        name: patch.name,
      })
      return { id }
    }),
  )

export const adminSetDefaultLevelFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      await getLevelOrThrow(data.id)

      // 同批把其它等级置非默认 + 目标置默认，避免出现两个默认
      const now = new Date()
      await db.batch([
        db
          .update(userLevel)
          .set({ isDefault: false, updatedAt: now })
          .where(eq(userLevel.isDefault, true)),
        db
          .update(userLevel)
          .set({ isDefault: true, updatedAt: now })
          .where(eq(userLevel.id, data.id)),
      ] as never)

      await bumpLevelsVersion()
      await audit(actor.id, 'level.set_default', 'user_level', data.id)
      return { id: data.id }
    }),
  )

export const adminDeleteLevelFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const level = await getLevelOrThrow(data.id)
      if (level.isDefault) {
        throw new AppError(
          'conflict',
          '默认等级不能删除，请先把其它等级设为默认',
          409,
        )
      }

      const used = await db
        .select({ count: sql<number>`count(*)` })
        .from(user)
        .where(eq(user.levelId, data.id))
      if (Number(used[0]?.count ?? 0) > 0) {
        throw new AppError(
          'conflict',
          '该等级仍被用户使用，请先把这些用户改到其它等级',
          409,
        )
      }

      // 升级码的目标等级是 NOT NULL，删等级前必须先处理掉相关升级码
      const codes = await db
        .select({ count: sql<number>`count(*)` })
        .from(levelUpgradeCode)
        .where(eq(levelUpgradeCode.levelId, data.id))
      if (Number(codes[0]?.count ?? 0) > 0) {
        throw new AppError(
          'conflict',
          '该等级仍有关联的升级码，请先删除这些升级码',
          409,
        )
      }

      // 不依赖外键的 ON DELETE SET NULL（libSQL 连接池只有首个连接开了 foreign_keys）
      await db
        .update(userLevel)
        .set({ autoUpgradeLevelId: null, autoUpgradeAfterDays: null })
        .where(eq(userLevel.autoUpgradeLevelId, data.id))

      await db.delete(userLevel).where(eq(userLevel.id, data.id))
      await bumpLevelsVersion()
      await audit(actor.id, 'level.delete', 'user_level', data.id, {
        name: level.name,
      })
      return { id: data.id }
    }),
  )
