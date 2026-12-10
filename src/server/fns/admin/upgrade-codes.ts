import { createServerFn } from '@tanstack/react-start'
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '#/db/client'
import {
  levelUpgradeCode,
  levelUpgradeRedemption,
  userLevel,
} from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { AppError, attempt, isUniqueConstraintError } from '#/server/errors'
import {
  generateUpgradeCode,
  normalizeUpgradeCode,
} from '#/server/level-upgrade'

import { audit, idPart } from './shared'

/** 毫秒时间戳；null / 缺省 = 该侧不限制 */
const timeSchema = z.number().int().min(0).max(4_102_444_800_000).nullable()

const createSchema = z.object({
  levelId: z.string().min(1),
  note: z.string().max(120).nullable().optional(),
  /** null = 不限次数 */
  maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
  startsAt: timeSchema.optional(),
  endsAt: timeSchema.optional(),
  /** 自定义码；留空则随机生成 */
  code: z.string().max(40).nullable().optional(),
})

const updateSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean().optional(),
  note: z.string().max(120).nullable().optional(),
  maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
  startsAt: timeSchema.optional(),
  endsAt: timeSchema.optional(),
})

function assertWindow(
  startsAt: number | null | undefined,
  endsAt: number | null | undefined,
): void {
  if (startsAt != null && endsAt != null && endsAt <= startsAt) {
    throw new AppError('validation_failed', '失效时间必须晚于生效时间')
  }
}

export const adminListUpgradeCodesFn = createServerFn({
  method: 'GET',
}).handler(async () =>
  attempt(async () => {
    await requireAdmin()
    const [rows, levels] = await Promise.all([
      db
        .select()
        .from(levelUpgradeCode)
        .orderBy(desc(levelUpgradeCode.createdAt)),
      db.select({ id: userLevel.id, name: userLevel.name }).from(userLevel),
    ])
    const levelName = new Map(levels.map((row) => [row.id, row.name]))

    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      levelId: row.levelId,
      levelName: levelName.get(row.levelId) ?? '（等级已删除）',
      note: row.note,
      maxUses: row.maxUses,
      usedCount: row.usedCount,
      startsAt: row.startsAt ? row.startsAt.getTime() : null,
      endsAt: row.endsAt ? row.endsAt.getTime() : null,
      enabled: row.enabled,
      createdAt: row.createdAt.getTime(),
    }))
  }),
)

export const adminCreateUpgradeCodeFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => createSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()

      const level = (
        await db
          .select({ id: userLevel.id, name: userLevel.name })
          .from(userLevel)
          .where(eq(userLevel.id, data.levelId))
          .limit(1)
      ).at(0)
      if (!level) throw new AppError('not_found', '等级不存在', 404)

      assertWindow(data.startsAt, data.endsAt)

      const custom = data.code ? normalizeUpgradeCode(data.code) : ''
      if (custom && !/^[A-Z0-9]{6,32}$/.test(custom)) {
        throw new AppError(
          'validation_failed',
          '自定义升级码只能是 6-32 位字母或数字',
        )
      }
      const code = custom || generateUpgradeCode()

      const id = idPart()
      const now = new Date()
      try {
        await db.insert(levelUpgradeCode).values({
          id,
          code,
          levelId: level.id,
          note: data.note ?? null,
          maxUses: data.maxUses ?? null,
          usedCount: 0,
          startsAt: data.startsAt ? new Date(data.startsAt) : null,
          endsAt: data.endsAt ? new Date(data.endsAt) : null,
          enabled: true,
          createdAt: now,
          updatedAt: now,
        })
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new AppError('conflict', '升级码已存在，请换一个', 409)
        }
        throw error
      }

      await audit(actor.id, 'upgrade_code.create', 'level_upgrade_code', id, {
        code,
        levelId: level.id,
        maxUses: data.maxUses ?? null,
      })
      return { id, code }
    }),
  )

export const adminUpdateUpgradeCodeFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => updateSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const { id, ...patch } = data

      const current = (
        await db
          .select()
          .from(levelUpgradeCode)
          .where(eq(levelUpgradeCode.id, id))
          .limit(1)
      ).at(0)
      if (!current) throw new AppError('not_found', '升级码不存在', 404)

      const startsAt =
        patch.startsAt === undefined
          ? current.startsAt
          : patch.startsAt
            ? new Date(patch.startsAt)
            : null
      const endsAt =
        patch.endsAt === undefined
          ? current.endsAt
          : patch.endsAt
            ? new Date(patch.endsAt)
            : null
      assertWindow(startsAt?.getTime(), endsAt?.getTime())

      const maxUses =
        patch.maxUses === undefined ? current.maxUses : patch.maxUses
      // 上限不能低于已用次数，否则会出现「已用 5 次但上限 3 次」的矛盾状态
      if (maxUses !== null && maxUses < current.usedCount) {
        throw new AppError(
          'validation_failed',
          `使用次数上限不能小于已兑换次数（${current.usedCount}）`,
        )
      }

      await db
        .update(levelUpgradeCode)
        .set({
          enabled: patch.enabled ?? current.enabled,
          note: patch.note === undefined ? current.note : patch.note,
          maxUses,
          startsAt,
          endsAt,
          updatedAt: new Date(),
        })
        .where(eq(levelUpgradeCode.id, id))

      await audit(actor.id, 'upgrade_code.update', 'level_upgrade_code', id, {
        enabled: patch.enabled ?? current.enabled,
        maxUses,
      })
      return { id }
    }),
  )

export const adminDeleteUpgradeCodeFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string().min(1) }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const current = (
        await db
          .select({ id: levelUpgradeCode.id, code: levelUpgradeCode.code })
          .from(levelUpgradeCode)
          .where(eq(levelUpgradeCode.id, data.id))
          .limit(1)
      ).at(0)
      if (!current) throw new AppError('not_found', '升级码不存在', 404)

      // 显式删除兑换记录，不依赖 ON DELETE CASCADE
      await db.batch([
        db
          .delete(levelUpgradeRedemption)
          .where(eq(levelUpgradeRedemption.codeId, data.id)),
        db.delete(levelUpgradeCode).where(eq(levelUpgradeCode.id, data.id)),
      ] as never)

      await audit(
        actor.id,
        'upgrade_code.delete',
        'level_upgrade_code',
        data.id,
      )
      return { id: data.id }
    }),
  )

/** 兑换记录（最近 N 条），用于后台核对升级来源 */
export const adminListUpgradeRedemptionsFn = createServerFn({ method: 'GET' })
  .validator((data: unknown) =>
    z
      .object({
        codeId: z.string().min(1).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      await requireAdmin()
      const rows = await db
        .select({
          id: levelUpgradeRedemption.id,
          codeId: levelUpgradeRedemption.codeId,
          code: levelUpgradeCode.code,
          userId: levelUpgradeRedemption.userId,
          fromLevelId: levelUpgradeRedemption.fromLevelId,
          toLevelId: levelUpgradeRedemption.toLevelId,
          createdAt: levelUpgradeRedemption.createdAt,
        })
        .from(levelUpgradeRedemption)
        .innerJoin(
          levelUpgradeCode,
          eq(levelUpgradeCode.id, levelUpgradeRedemption.codeId),
        )
        .where(
          data.codeId
            ? eq(levelUpgradeRedemption.codeId, data.codeId)
            : undefined,
        )
        .orderBy(desc(levelUpgradeRedemption.createdAt))
        .limit(data.limit ?? 50)

      return rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.getTime(),
      }))
    }),
  )
