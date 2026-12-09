import { createServerFn } from '@tanstack/react-start'
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db/client'
import { auditLog, unroutedMessage, user, webhookEvent } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { attempt } from '#/server/errors'

const logQuerySchema = z.object({
  limit: z.number().int().min(1).max(200).optional(),
  offset: z.number().int().min(0).max(100_000).optional(),
})

export const adminListAuditFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => logQuerySchema.parse(data ?? {}))
  .handler(async ({ data }) =>
    attempt(async () => {
      await requireAdmin()
      const limit = data.limit ?? 100
      const offset = data.offset ?? 0
      const rows = await db
        .select({
          id: auditLog.id,
          action: auditLog.action,
          targetType: auditLog.targetType,
          targetId: auditLog.targetId,
          createdAt: auditLog.createdAt,
          actorEmail: user.email,
        })
        .from(auditLog)
        .leftJoin(user, eq(user.id, auditLog.actorUserId))
        .orderBy(desc(auditLog.createdAt))
        .limit(limit + 1)
        .offset(offset)
      const hasMore = rows.length > limit
      return {
        rows: (hasMore ? rows.slice(0, limit) : rows).map((row) => ({
          ...row,
          createdAt: row.createdAt.getTime(),
        })),
        hasMore,
      }
    }),
  )

export const adminListWebhookEventsFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => logQuerySchema.parse(data ?? {}))
  .handler(async ({ data }) =>
    attempt(async () => {
      await requireAdmin()
      const limit = data.limit ?? 100
      const offset = data.offset ?? 0
      const rows = await db
        .select({
          id: webhookEvent.id,
          type: webhookEvent.type,
          status: webhookEvent.status,
          error: webhookEvent.error,
          receivedAt: webhookEvent.receivedAt,
        })
        .from(webhookEvent)
        .orderBy(desc(webhookEvent.receivedAt))
        .limit(limit + 1)
        .offset(offset)
      const hasMore = rows.length > limit
      return {
        rows: (hasMore ? rows.slice(0, limit) : rows).map((row) => ({
          ...row,
          receivedAt: row.receivedAt.getTime(),
        })),
        hasMore,
      }
    }),
  )

/** 未投递记录里的拟投递地址（to_json）；历史行可能为空或脏数据，解析失败按空处理 */
function parseUnroutedRecipients(raw: string | null): string[] {
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : []
  } catch {
    return []
  }
}

export const adminListUnroutedFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => logQuerySchema.parse(data ?? {}))
  .handler(async ({ data }) =>
    attempt(async () => {
      await requireAdmin()
      const limit = data.limit ?? 50
      const offset = data.offset ?? 0
      const rows = await db
        .select({
          id: unroutedMessage.id,
          from: unroutedMessage.fromAddress,
          toJson: unroutedMessage.toJson,
          subject: unroutedMessage.subject,
          reason: unroutedMessage.reason,
          createdAt: unroutedMessage.createdAt,
        })
        .from(unroutedMessage)
        .orderBy(desc(unroutedMessage.createdAt))
        .limit(limit + 1)
        .offset(offset)
      const hasMore = rows.length > limit
      return {
        rows: (hasMore ? rows.slice(0, limit) : rows).map(
          ({ toJson, ...row }) => ({
            ...row,
            to: parseUnroutedRecipients(toJson),
            createdAt: row.createdAt.getTime(),
          }),
        ),
        hasMore,
      }
    }),
  )
