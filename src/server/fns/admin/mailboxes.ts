import { createServerFn } from '@tanstack/react-start'
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db/client'
import { domain, mailbox, message, user } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { AppError, attempt } from '#/server/errors'
import { softDeleteMailbox } from '#/server/mail/mailbox-quota'
import { containsInsensitive } from '#/server/sql'

import { audit } from './shared'

const mailboxFilterSchema = z.object({
  q: z.string().max(120).optional(),
  kind: z.enum(['permanent', 'temp', 'agent']).optional(),
  status: z.enum(['active', 'expired', 'disabled', 'deleted']).optional(),
  domainId: z.string().max(64).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).max(100_000).optional(),
})

export const adminListMailboxesFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => mailboxFilterSchema.parse(data ?? {}))
  .handler(async ({ data }) =>
    attempt(async () => {
      await requireAdmin()
      const limit = data.limit ?? 50
      const offset = data.offset ?? 0
      const q = data.q?.trim()
      const now = new Date()

      // sweep 每分钟才把过期别名邮箱落成 status='expired'；面板按 expires_at
      // 预判一次，避免「考察期已结束」的邮箱在两次清扫之间显示成正常。
      const expiredTemp = and(
        eq(mailbox.kind, 'temp'),
        eq(mailbox.status, 'active'),
        isNotNull(mailbox.expiresAt),
        lte(mailbox.expiresAt, now),
      )
      const activeCondition = and(
        eq(mailbox.status, 'active'),
        or(
          ne(mailbox.kind, 'temp'),
          // 已保留的别名邮箱 expires_at 为 NULL
          isNull(mailbox.expiresAt),
          gt(mailbox.expiresAt, now),
        ),
      )
      const statusCondition =
        data.status === undefined
          ? undefined
          : data.status === 'active'
            ? activeCondition
            : data.status === 'expired'
              ? or(eq(mailbox.status, 'expired'), expiredTemp)
              : eq(mailbox.status, data.status)

      const where = and(
        q
          ? or(
              containsInsensitive(mailbox.address, q),
              containsInsensitive(user.email, q),
              containsInsensitive(user.name, q),
            )
          : undefined,
        data.kind ? eq(mailbox.kind, data.kind) : undefined,
        statusCondition,
        data.domainId ? eq(mailbox.domainId, data.domainId) : undefined,
      )

      const rows = await db
        .select({
          id: mailbox.id,
          address: mailbox.address,
          localPart: mailbox.localPart,
          displayName: mailbox.displayName,
          kind: mailbox.kind,
          status: mailbox.status,
          expiresAt: mailbox.expiresAt,
          retainedAt: mailbox.retainedAt,
          lastReceivedAt: mailbox.lastReceivedAt,
          createdAt: mailbox.createdAt,
          deletedAt: mailbox.deletedAt,
          domain: domain.hostname,
          ownerId: mailbox.userId,
          ownerEmail: user.email,
          ownerName: user.name,
        })
        .from(mailbox)
        .leftJoin(domain, eq(domain.id, mailbox.domainId))
        .leftJoin(user, eq(user.id, mailbox.userId))
        .where(where)
        .orderBy(desc(mailbox.createdAt), desc(mailbox.id))
        .limit(limit + 1)
        .offset(offset)

      const hasMore = rows.length > limit
      const page = hasMore ? rows.slice(0, limit) : rows
      const ids = page.map((row) => row.id)

      const [totalRows, messageCounts] = await Promise.all([
        db
          .select({ count: sql<number>`count(*)` })
          .from(mailbox)
          .leftJoin(user, eq(user.id, mailbox.userId))
          .where(where),
        // 邮件数同样用 GROUP BY 聚合，而不是每个邮箱跑一条相关子查询
        ids.length > 0
          ? db
              .select({
                mailboxId: message.mailboxId,
                total: sql<number>`count(*)`,
                unread: sql<number>`sum(case when direction = 'inbound' and folder = 'inbox' and is_read = 0 then 1 else 0 end)`,
              })
              .from(message)
              .where(inArray(message.mailboxId, ids))
              .groupBy(message.mailboxId)
          : Promise.resolve(
              [] as { mailboxId: string; total: number; unread: number }[],
            ),
      ])

      const countsByMailbox = new Map(
        messageCounts.map((row) => [
          row.mailboxId,
          { total: Number(row.total), unread: Number(row.unread) },
        ]),
      )
      const nowMs = now.getTime()

      return {
        rows: page.map((row) => {
          const expiresAt = row.expiresAt ? row.expiresAt.getTime() : null
          const retained = row.kind === 'temp' && Boolean(row.retainedAt)
          const status =
            row.status === 'active' &&
            row.kind === 'temp' &&
            expiresAt !== null &&
            expiresAt <= nowMs
              ? ('expired' as const)
              : row.status
          const counts = countsByMailbox.get(row.id)
          return {
            id: row.id,
            address: row.address,
            localPart: row.localPart,
            displayName: row.displayName,
            kind: row.kind,
            status,
            domain: row.domain ?? '',
            ownerId: row.ownerId,
            ownerEmail: row.ownerEmail ?? '',
            ownerName: row.ownerName ?? '',
            expiresAt,
            retained,
            retainedAt: row.retainedAt ? row.retainedAt.getTime() : null,
            lastReceivedAt: row.lastReceivedAt
              ? row.lastReceivedAt.getTime()
              : null,
            createdAt: row.createdAt.getTime(),
            deletedAt: row.deletedAt ? row.deletedAt.getTime() : null,
            messageCount: counts?.total ?? 0,
            unreadCount: counts?.unread ?? 0,
          }
        }),
        hasMore,
        total: Number(totalRows[0]?.count ?? 0),
      }
    }),
  )

/**
 * 停用 / 启用邮箱。
 *
 * 停用后收信按 unrouted 丢弃、用户侧访问被拒；启用只允许在 active ↔ disabled
 * 之间切换。已过期或已删除的邮箱不在这里复活——别名邮箱「失效后不复活」。
 */
export const adminSetMailboxStatusFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z.object({ id: z.string(), disabled: z.boolean() }).parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const row = (
        await db
          .select({
            id: mailbox.id,
            kind: mailbox.kind,
            status: mailbox.status,
            address: mailbox.address,
            expiresAt: mailbox.expiresAt,
            retainedAt: mailbox.retainedAt,
          })
          .from(mailbox)
          .where(eq(mailbox.id, data.id))
          .limit(1)
      ).at(0)
      if (!row) throw new AppError('not_found', '邮箱不存在', 404)
      if (row.status === 'deleted') {
        throw new AppError('conflict', '邮箱已删除，无法修改状态', 409)
      }
      if (row.status === 'expired') {
        throw new AppError('conflict', '已过期的邮箱不能修改状态', 409)
      }
      if (
        !data.disabled &&
        row.kind === 'temp' &&
        !row.retainedAt &&
        row.expiresAt &&
        row.expiresAt.getTime() <= Date.now()
      ) {
        throw new AppError(
          'conflict',
          '别名邮箱的考察期已结束，不能重新启用',
          409,
        )
      }

      const status = data.disabled ? ('disabled' as const) : ('active' as const)
      await db
        .update(mailbox)
        .set({ status, updatedAt: new Date() })
        .where(eq(mailbox.id, row.id))
      await audit(actor.id, 'mailbox.status', 'mailbox', row.id, {
        address: row.address,
        status,
      })
      return { id: row.id, status }
    }),
  )

/** 管理员删除邮箱：与用户自助删除一致，走软删 + 墓碑化 + 归还主邮箱配额。 */
export const adminDeleteMailboxFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const row = (
        await db
          .select({
            id: mailbox.id,
            kind: mailbox.kind,
            status: mailbox.status,
            address: mailbox.address,
          })
          .from(mailbox)
          .where(eq(mailbox.id, data.id))
          .limit(1)
      ).at(0)
      if (!row) throw new AppError('not_found', '邮箱不存在', 404)
      if (row.status !== 'deleted') {
        await softDeleteMailbox({
          id: row.id,
          address: row.address,
          kind: row.kind,
        })
        await audit(actor.id, 'mailbox.delete', 'mailbox', row.id, {
          address: row.address,
          kind: row.kind,
        })
      }
      return { id: row.id }
    }),
  )
