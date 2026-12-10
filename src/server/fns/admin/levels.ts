import { createServerFn } from '@tanstack/react-start'
import { asc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '#/db/client'
import { user, userLevel } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { AppError, attempt } from '#/server/errors'
import { bumpLevelsVersion, getLevelOrThrow } from '#/server/levels'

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
  /** null / 空数组 = 不限制域名 */
  permanentDomainIds: domainIdsSchema,
  tempDomainIds: domainIdsSchema,
  allowAttachments: z.boolean(),
  sortOrder: z.number().int().min(-1000).max(1000),
  upgradeHint: z.string().max(200).nullable().optional(),
})

/** null / 空数组统一存 null，避免 "[]" 与 null 两种「不限制」表示 */
function serializeDomainIds(ids: string[] | null | undefined): string | null {
  if (!ids || ids.length === 0) return null
  return JSON.stringify(Array.from(new Set(ids)))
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
      const countByLevel = new Map(
        counts
          .filter((row) => row.levelId)
          .map((row) => [row.levelId as string, Number(row.count)]),
      )

      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        permanentMailboxLimit: row.permanentMailboxLimit,
        tempCreatePerHour: row.tempCreatePerHour,
        dailySendLimit: row.dailySendLimit,
        permanentDomainIds: row.permanentDomainIdsJson
          ? (JSON.parse(row.permanentDomainIdsJson) as string[])
          : null,
        tempDomainIds: row.tempDomainIdsJson
          ? (JSON.parse(row.tempDomainIdsJson) as string[])
          : null,
        allowAttachments: row.allowAttachments,
        isDefault: row.isDefault,
        sortOrder: row.sortOrder,
        upgradeHint: row.upgradeHint,
        userCount: countByLevel.get(row.id) ?? 0,
      }))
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
      await db.insert(userLevel).values({
        id,
        name: data.name,
        description: data.description ?? null,
        permanentMailboxLimit: data.permanentMailboxLimit,
        tempCreatePerHour: data.tempCreatePerHour,
        dailySendLimit: data.dailySendLimit,
        permanentDomainIdsJson: serializeDomainIds(data.permanentDomainIds),
        tempDomainIdsJson: serializeDomainIds(data.tempDomainIds),
        allowAttachments: data.allowAttachments,
        isDefault: false,
        sortOrder: data.sortOrder,
        upgradeHint: data.upgradeHint ?? null,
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
        .where(sql`${userLevel.name} = ${patch.name} and ${userLevel.id} <> ${id}`)
        .limit(1)
      if (conflict.length > 0) {
        throw new AppError('conflict', '同名等级已存在', 409)
      }

      await db
        .update(userLevel)
        .set({
          name: patch.name,
          description: patch.description ?? null,
          permanentMailboxLimit: patch.permanentMailboxLimit,
          tempCreatePerHour: patch.tempCreatePerHour,
          dailySendLimit: patch.dailySendLimit,
          permanentDomainIdsJson: serializeDomainIds(patch.permanentDomainIds),
          tempDomainIdsJson: serializeDomainIds(patch.tempDomainIds),
          allowAttachments: patch.allowAttachments,
          sortOrder: patch.sortOrder,
          upgradeHint: patch.upgradeHint ?? null,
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

      await db.delete(userLevel).where(eq(userLevel.id, data.id))
      await bumpLevelsVersion()
      await audit(actor.id, 'level.delete', 'user_level', data.id, {
        name: level.name,
      })
      return { id: data.id }
    }),
  )
