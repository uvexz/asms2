import { createServerFn } from '@tanstack/react-start'
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db/client'
import {
  auditLog,
  providerConfig,
  unroutedMessage,
  user,
  webhookEndpoint,
  webhookEvent,
} from '#/db/schema'
import { parseWebhookOutcome, parseWebhookPayloadJson } from '#/lib/webhook-log'
import { requireAdmin } from '#/server/auth/guards'
import { attempt } from '#/server/errors'

const logQuerySchema = z.object({
  limit: z.number().int().min(1).max(200).optional(),
  offset: z.number().int().min(0).max(100_000).optional(),
})

const webhookLogQuerySchema = logQuerySchema.extend({
  status: z.enum(['received', 'processed', 'ignored', 'failed']).optional(),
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
  .validator((data: unknown) => webhookLogQuerySchema.parse(data ?? {}))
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
          outcome: webhookEvent.outcome,
          payloadJson: webhookEvent.payloadJson,
          attempts: webhookEvent.attempts,
          providerEventId: webhookEvent.providerEventId,
          receivedAt: webhookEvent.receivedAt,
          processedAt: webhookEvent.processedAt,
          endpointId: webhookEvent.endpointId,
          endpointLabel: webhookEndpoint.label,
          providerKind: providerConfig.kind,
          providerLabel: providerConfig.label,
        })
        .from(webhookEvent)
        .leftJoin(
          webhookEndpoint,
          eq(webhookEndpoint.id, webhookEvent.endpointId),
        )
        .leftJoin(
          providerConfig,
          eq(providerConfig.id, webhookEvent.providerConfigId),
        )
        .where(data.status ? eq(webhookEvent.status, data.status) : undefined)
        .orderBy(desc(webhookEvent.receivedAt))
        .limit(limit + 1)
        .offset(offset)
      const hasMore = rows.length > limit
      return {
        rows: (hasMore ? rows.slice(0, limit) : rows).map(
          ({ payloadJson, outcome, ...row }) => ({
            ...row,
            payloadJson,
            receivedAt: row.receivedAt.getTime(),
            processedAt: row.processedAt ? row.processedAt.getTime() : null,
            outcome: parseWebhookOutcome(outcome),
            summary: parseWebhookPayloadJson(payloadJson).summary,
          }),
        ),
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
