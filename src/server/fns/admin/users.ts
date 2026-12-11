import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db/client'
import {
  account,
  auditLog,
  authProvider,
  dailyUsage,
  mailbox,
  message,
  passkey,
  session,
  user,
  userActivity,
  userLevel,
} from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { accountKind, accountLabel } from '#/server/auth/provider-labels'
import type { LoginAccountKind } from '#/server/auth/provider-labels'
import { AppError, attempt } from '#/server/errors'
import { containsInsensitive } from '#/server/sql'

import { audit } from './shared'

export const adminListUsersFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        q: z.string().max(80).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).max(100_000).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      await requireAdmin()
      const limit = data.limit ?? 50
      const offset = data.offset ?? 0
      const q = data.q?.trim()
      const conditions = q ? containsInsensitive(user.email, q) : undefined

      const rows = await db
        .select({
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          banned: user.banned,
          mailboxLimit: user.mailboxLimit,
          sendLimit: user.sendLimit,
          levelId: user.levelId,
          createdAt: user.createdAt,
        })
        .from(user)
        .where(conditions)
        .orderBy(desc(user.createdAt))
        .limit(limit + 1)
        .offset(offset)

      const hasMore = rows.length > limit
      const page = hasMore ? rows.slice(0, limit) : rows
      const ids = page.map((row) => row.id)

      // 登录来源按 account 行（credential / 各 OAuth provider）聚合，
      // Passkey 在独立表里，按用户计数单独展示
      const [
        links,
        passkeyCounts,
        loginProviders,
        mailboxCounts,
        activityLast,
        sessionLast,
      ] = await Promise.all([
        ids.length > 0
          ? db
              .select({
                userId: account.userId,
                providerId: account.providerId,
              })
              .from(account)
              .where(inArray(account.userId, ids))
              .orderBy(account.createdAt)
          : Promise.resolve([] as { userId: string; providerId: string }[]),
        ids.length > 0
          ? db
              .select({
                userId: passkey.userId,
                count: sql<number>`count(*)`,
              })
              .from(passkey)
              .where(inArray(passkey.userId, ids))
              .groupBy(passkey.userId)
          : Promise.resolve([] as { userId: string; count: number }[]),
        db
          .select({
            providerId: authProvider.providerId,
            displayName: authProvider.displayName,
            kind: authProvider.kind,
          })
          .from(authProvider),
        // 邮箱数用 GROUP BY 单独聚合。不要写成 select 里的相关子查询：
        // 单表查询时 drizzle 会把 `${user.id}` 渲染成不带表名的 "id"，
        // 子查询里的 "id" 因此绑定到 mailbox 自己的主键，计数恒为 0。
        ids.length > 0
          ? db
              .select({
                userId: mailbox.userId,
                count: sql<number>`count(*)`,
              })
              .from(mailbox)
              .where(
                and(
                  inArray(mailbox.userId, ids),
                  ne(mailbox.status, 'deleted'),
                ),
              )
              .groupBy(mailbox.userId)
          : Promise.resolve([] as { userId: string; count: number }[]),
        // 最近活跃：活动日志比 session 保留更久；两者取较大值。
        // 直接 max() 原始时间戳列，避免在 SQLite 里做时间函数运算。
        ids.length > 0
          ? db
              .select({
                userId: userActivity.userId,
                lastAt: sql<number | null>`max(${userActivity.createdAt})`,
              })
              .from(userActivity)
              .where(inArray(userActivity.userId, ids))
              .groupBy(userActivity.userId)
          : Promise.resolve([] as { userId: string; lastAt: number | null }[]),
        ids.length > 0
          ? db
              .select({
                userId: session.userId,
                lastAt: sql<number | null>`max(${session.updatedAt})`,
              })
              .from(session)
              .where(inArray(session.userId, ids))
              .groupBy(session.userId)
          : Promise.resolve([] as { userId: string; lastAt: number | null }[]),
      ])

      const providerById = new Map(
        loginProviders.map((row) => [row.providerId, row]),
      )
      const passkeyByUser = new Map(
        passkeyCounts.map((row) => [row.userId, Number(row.count)]),
      )
      const mailboxesByUser = new Map(
        mailboxCounts.map((row) => [row.userId, Number(row.count)]),
      )
      const lastActiveByUser = new Map<string, number>()
      for (const entry of [...activityLast, ...sessionLast]) {
        const seconds = Number(entry.lastAt ?? 0)
        if (!Number.isFinite(seconds) || seconds <= 0) continue
        lastActiveByUser.set(
          entry.userId,
          Math.max(lastActiveByUser.get(entry.userId) ?? 0, seconds * 1000),
        )
      }

      // 同一 provider 理论上只有一条 account 行；历史脏数据存在重复，这里按 providerId 去重
      const methodsByUser = new Map<
        string,
        { providerId: string; label: string; kind: LoginAccountKind }[]
      >()
      for (const link of links) {
        const provider = providerById.get(link.providerId)
        const list = methodsByUser.get(link.userId) ?? []
        if (list.some((item) => item.providerId === link.providerId)) continue
        list.push({
          providerId: link.providerId,
          label: accountLabel(link.providerId, provider?.displayName),
          kind: accountKind(link.providerId, provider?.kind),
        })
        methodsByUser.set(link.userId, list)
      }

      return {
        rows: page.map((row) => ({
          ...row,
          createdAt: row.createdAt.getTime(),
          mailboxCount: mailboxesByUser.get(row.id) ?? 0,
          passkeyCount: passkeyByUser.get(row.id) ?? 0,
          lastActiveAt: lastActiveByUser.get(row.id) ?? null,
          // 顺序即绑定顺序，第一条是注册时的来源
          loginMethods: methodsByUser.get(row.id) ?? [],
        })),
        hasMore,
      }
    }),
  )

export const adminUpdateUserFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        id: z.string(),
        role: z.enum(['user', 'admin']).optional(),
        banned: z.boolean().optional(),
        mailboxLimit: z.number().int().min(0).max(100).nullable().optional(),
        sendLimit: z.number().int().min(0).max(1000).nullable().optional(),
        // null 表示不分配等级（回落站点兜底）；非空时必须指向存在的等级
        levelId: z.string().nullable().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      if (data.id === actor.id && data.role === 'user') {
        throw new AppError('validation_failed', '不能降级自己')
      }
      if (data.id === actor.id && data.banned === true) {
        throw new AppError('validation_failed', '不能封禁自己')
      }

      const current = (
        await db
          .select({
            role: user.role,
            banned: user.banned,
            levelId: user.levelId,
          })
          .from(user)
          .where(eq(user.id, data.id))
          .limit(1)
      )[0] as
        | {
            role: string | null
            banned: boolean | null
            levelId: string | null
          }
        | undefined
      if (!current) throw new AppError('not_found', '用户不存在', 404)

      const removesActiveAdmin =
        current.role === 'admin' &&
        !current.banned &&
        (data.role === 'user' || data.banned === true)
      if (removesActiveAdmin) {
        const admins = await db
          .select({ count: sql<number>`count(*)` })
          .from(user)
          .where(
            and(eq(user.role, 'admin'), sql`coalesce(${user.banned}, 0) = 0`),
          )
        if (Number(admins[0]?.count ?? 0) <= 1) {
          throw new AppError(
            'conflict',
            '至少保留一个未封禁的管理员,不能封禁或降级最后一个管理员',
            409,
          )
        }
      }

      if (data.levelId) {
        const level = await db
          .select({ id: userLevel.id })
          .from(userLevel)
          .where(eq(userLevel.id, data.levelId))
          .limit(1)
        if (level.length === 0) {
          throw new AppError('not_found', '等级不存在', 404)
        }
      }

      const { id, ...patch } = data
      // 改级会重置自动升级的计时起点：停留时长从进入新等级那一刻算起
      const levelChanged =
        data.levelId !== undefined && data.levelId !== current.levelId
      await db
        .update(user)
        .set({
          ...patch,
          ...(levelChanged ? { levelSince: new Date() } : {}),
          updatedAt: new Date(),
        })
        .where(eq(user.id, id))

      // 封禁或管理员降权时立即撤销已有会话（已全局关闭 cookieCache）
      if (
        (patch.banned === true && !current.banned) ||
        (patch.role === 'user' && current.role === 'admin')
      ) {
        await db.delete(session).where(eq(session.userId, id))
      }

      await audit(actor.id, 'user.update', 'user', id, patch)
      return { id }
    }),
  )

/**
 * 管理员强制下线：撤销指定用户的全部会话。
 *
 * 此前只有封禁/降权会删会话（见 adminUpdateUserFn），账号疑似泄露但还不该封禁时
 * 管理员没有处置手段（审计 H4）。这里单独提供一个入口，不改角色、不写 banned。
 */
export const adminRevokeUserSessionsFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      if (data.id === actor.id) {
        throw new AppError(
          'validation_failed',
          '不能撤销自己的会话，请到「个人设置 → 登录设备」操作',
        )
      }

      const target = (
        await db
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, data.id))
          .limit(1)
      ).at(0)
      if (!target) throw new AppError('not_found', '用户不存在', 404)

      const revoked = await db
        .delete(session)
        .where(eq(session.userId, data.id))
        .returning({ id: session.id })

      await audit(actor.id, 'user.revoke_sessions', 'user', data.id, {
        revoked: revoked.length,
      })
      return { id: data.id, revoked: revoked.length }
    }),
  )

const userLogQuerySchema = z.object({
  id: z.string().min(1).max(64),
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).max(100_000).optional(),
})

/** 经过 server fn 序列化校验的 JSON 值类型；不能直接用 Record<string, unknown> */
type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }
type JsonObject = { [key: string]: JsonValue }

/** 详情/审计里的 JSON 列历史上有脏数据，解析失败一律按空处理 */
function parseJsonRecord(raw: string | null): JsonObject | null {
  if (!raw) return null
  try {
    const value: unknown = JSON.parse(raw)
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as JsonObject)
      : null
  } catch {
    return null
  }
}

/**
 * 管理员查看单个用户的日志：账号概况、当前会话、邮箱、近 7 天用量、
 * 用户活动流水（分页）与管理员对该用户的审计记录。
 *
 * 活动流水与审计分开返回，是因为两者生命周期与权限语义不同：
 * 前者随账号注销删除，后者按审计保留期留存。
 */
type UserLogQuery = z.infer<typeof userLogQuerySchema>

async function buildUserLog(data: UserLogQuery) {
  const limit = data.limit ?? 50
  const offset = data.offset ?? 0

  const target = (
    await db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        banned: user.banned,
        emailVerified: user.emailVerified,
        createdAt: user.createdAt,
        levelId: user.levelId,
        mailboxLimit: user.mailboxLimit,
        sendLimit: user.sendLimit,
      })
      .from(user)
      .where(eq(user.id, data.id))
      .limit(1)
  ).at(0)
  if (!target) throw new AppError('not_found', '用户不存在', 404)

  const [
    activityRows,
    auditRows,
    sessions,
    mailboxes,
    usageRows,
    directionRows,
    mailboxCountRows,
    sessionCountRows,
    lastActivityRows,
    lastSessionRows,
  ] = await Promise.all([
    db
      .select({
        id: userActivity.id,
        action: userActivity.action,
        detailJson: userActivity.detailJson,
        ip: userActivity.ip,
        userAgent: userActivity.userAgent,
        createdAt: userActivity.createdAt,
      })
      .from(userActivity)
      .where(eq(userActivity.userId, data.id))
      .orderBy(desc(userActivity.createdAt), desc(userActivity.id))
      .limit(limit + 1)
      .offset(offset),
    db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        actorUserId: auditLog.actorUserId,
        actorRole: auditLog.actorRole,
        metaJson: auditLog.metaJson,
        ip: auditLog.ip,
        userAgent: auditLog.userAgent,
        createdAt: auditLog.createdAt,
        actorEmail: user.email,
      })
      .from(auditLog)
      .leftJoin(user, eq(user.id, auditLog.actorUserId))
      .where(
        or(
          eq(auditLog.actorUserId, data.id),
          and(eq(auditLog.targetType, 'user'), eq(auditLog.targetId, data.id)),
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(30),
    db
      .select({
        id: session.id,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        expiresAt: session.expiresAt,
        ipAddress: session.ipAddress,
        userAgent: session.userAgent,
      })
      .from(session)
      .where(eq(session.userId, data.id))
      .orderBy(desc(session.createdAt))
      .limit(10),
    db
      .select({
        id: mailbox.id,
        address: mailbox.address,
        kind: mailbox.kind,
        status: mailbox.status,
        createdAt: mailbox.createdAt,
        lastReceivedAt: mailbox.lastReceivedAt,
        lastSentAt: mailbox.lastSentAt,
        deletedAt: mailbox.deletedAt,
      })
      .from(mailbox)
      .where(eq(mailbox.userId, data.id))
      .orderBy(desc(mailbox.updatedAt))
      .limit(10),
    db
      .select({
        usageDate: dailyUsage.usageDate,
        sentCount: dailyUsage.sentCount,
        receivedCount: dailyUsage.receivedCount,
      })
      .from(dailyUsage)
      .where(eq(dailyUsage.userId, data.id))
      .orderBy(desc(dailyUsage.usageDate))
      .limit(7),
    db
      .select({
        direction: message.direction,
        count: sql<number>`count(*)`,
      })
      .from(message)
      .where(eq(message.userId, data.id))
      .groupBy(message.direction),
    db
      .select({ count: sql<number>`count(*)` })
      .from(mailbox)
      .where(and(eq(mailbox.userId, data.id), ne(mailbox.status, 'deleted'))),
    db
      .select({ count: sql<number>`count(*)` })
      .from(session)
      .where(eq(session.userId, data.id)),
    db
      .select({ createdAt: userActivity.createdAt })
      .from(userActivity)
      .where(eq(userActivity.userId, data.id))
      .orderBy(desc(userActivity.createdAt))
      .limit(1),
    db
      .select({ updatedAt: session.updatedAt })
      .from(session)
      .where(eq(session.userId, data.id))
      .orderBy(desc(session.updatedAt))
      .limit(1),
  ])

  const hasMore = activityRows.length > limit
  const activityPage = hasMore ? activityRows.slice(0, limit) : activityRows
  const directionCount = new Map(
    directionRows.map((row) => [row.direction, Number(row.count)]),
  )
  const lastActiveAt = Math.max(
    lastActivityRows[0]?.createdAt.getTime() ?? 0,
    lastSessionRows[0]?.updatedAt.getTime() ?? 0,
  )

  return {
    user: {
      id: target.id,
      name: target.name,
      email: target.email,
      role: target.role,
      banned: Boolean(target.banned),
      emailVerified: Boolean(target.emailVerified),
      createdAt: target.createdAt.getTime(),
      levelId: target.levelId,
      mailboxLimit: target.mailboxLimit,
      sendLimit: target.sendLimit,
    },
    stats: {
      mailboxCount: Number(mailboxCountRows[0]?.count ?? 0),
      sessionCount: Number(sessionCountRows[0]?.count ?? 0),
      messageInbound: directionCount.get('inbound') ?? 0,
      messageOutbound: directionCount.get('outbound') ?? 0,
      lastActiveAt: lastActiveAt > 0 ? lastActiveAt : null,
    },
    sessions: sessions.map((row) => ({
      ...row,
      createdAt: row.createdAt.getTime(),
      updatedAt: row.updatedAt.getTime(),
      expiresAt: row.expiresAt.getTime(),
    })),
    mailboxes: mailboxes.map((row) => ({
      ...row,
      createdAt: row.createdAt.getTime(),
      lastReceivedAt: row.lastReceivedAt?.getTime() ?? null,
      lastSentAt: row.lastSentAt?.getTime() ?? null,
      deletedAt: row.deletedAt?.getTime() ?? null,
    })),
    dailyUsage: usageRows.map((row) => ({
      date: row.usageDate,
      sent: row.sentCount,
      received: row.receivedCount,
    })),
    activity: activityPage.map(({ detailJson, ...row }) => ({
      ...row,
      detail: parseJsonRecord(detailJson),
      createdAt: row.createdAt.getTime(),
    })),
    audit: auditRows.map(({ metaJson, ...row }) => ({
      ...row,
      direction: row.actorUserId === data.id ? 'self' : 'admin',
      meta: parseJsonRecord(metaJson),
      createdAt: row.createdAt.getTime(),
    })),
    hasMore,
  }
}

export const adminGetUserLogFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => userLogQuerySchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      await requireAdmin()
      return buildUserLog(data)
    }),
  )
