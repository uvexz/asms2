import { and, eq, ne, sql } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import { mailbox, mailboxQuota } from '#/db/schema'
import { AppError, isUniqueConstraintError } from '#/server/errors'

export type MailboxQuotaKind = 'permanent' | 'temp'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

/** UTC 秒对齐的小时桶；同一自然小时内的所有请求共用一个窗口。 */
export function quotaHourBucket(now = Date.now()): string {
  return String(Math.floor(now / 3_600_000))
}

export function isAddressConflict(error: unknown): boolean {
  return isUniqueConstraintError(error)
}

/**
 * 与 mailbox insert 放在同一个 batch 中，按受影响行数决定是否获得额度。
 * 并发下不再先 SELECT 后 INSERT；唯一的 mailboxId 可防止重复预占。
 */
export function reserveMailboxQuota(params: {
  userId: string
  kind: MailboxQuotaKind
  mailboxId: string
  limit: number
  hourBucket?: string
}) {
  const { userId, kind, mailboxId, limit } = params
  const hourBucket = kind === 'temp' ? params.hourBucket : null
  if (kind === 'temp' && !hourBucket) {
    throw new Error('别名邮箱配额缺少小时桶')
  }

  return db.run(sql`
    insert into mailbox_quota (id, user_id, kind, mailbox_id, hour_bucket, sent_at)
    select ${idPart()}, ${userId}, ${kind}, ${mailboxId}, ${hourBucket}, unixepoch()
    where (
      select count(*) from mailbox_quota
      where user_id = ${userId} and kind = ${kind}
        and (${hourBucket === null ? sql`1 = 1` : sql`hour_bucket = ${hourBucket}`})
    ) < ${limit}
    on conflict do nothing
  `)
}

export async function reserveMailboxQuotaOrThrow(params: {
  userId: string
  kind: MailboxQuotaKind
  mailboxId: string
  limit: number
  hourBucket?: string
}): Promise<void> {
  const result = await reserveMailboxQuota(params)
  if (Number(result.rowsAffected) > 0) return

  throw params.kind === 'permanent'
    ? new AppError(
        'mailbox_limit_reached',
        `主邮箱已达上限（${params.limit} 个），请先删除不再使用的邮箱`,
        409,
      )
    : new AppError('rate_limited', '别名邮箱创建过于频繁，请稍后再试', 429)
}

export function releaseMailboxQuota(mailboxId: string) {
  return db.delete(mailboxQuota).where(eq(mailboxQuota.mailboxId, mailboxId))
}

/**
 * 当前小时桶内已创建的别名邮箱数。
 *
 * 与 reserveMailboxQuota 同一口径：只数本小时桶的行，删除别名邮箱不会归还，
 * 因此展示值与实际限流判断一致。旧小时桶的行在 sweep 之前可能还在表里，必须按桶过滤。
 */
export async function getTempCreateCountThisHour(
  userId: string,
): Promise<number> {
  const row = (
    await db
      .select({ count: sql<number>`count(*)` })
      .from(mailboxQuota)
      .where(
        and(
          eq(mailboxQuota.userId, userId),
          eq(mailboxQuota.kind, 'temp'),
          eq(mailboxQuota.hourBucket, quotaHourBucket()),
        ),
      )
  ).at(0)
  return Number(row?.count ?? 0)
}

/** 软删与额度归还同批执行；已删除的邮箱不得再次归还额度。 */
export async function softDeleteMailbox(params: {
  id: string
  address: string
  kind: MailboxQuotaKind
  deletedAt?: Date
  now?: Date
}): Promise<void> {
  const now = params.now ?? new Date()
  const statements = [
    db
      .update(mailbox)
      .set({
        status: 'deleted',
        address: `${params.address}#${params.id}`,
        expiresAt: null,
        deletedAt: params.deletedAt ?? now,
        updatedAt: now,
      })
      .where(and(eq(mailbox.id, params.id), ne(mailbox.status, 'deleted'))),
    // 别名邮箱的 quota 行同时承担「每小时创建次数」计数,删除时不能归还,
    // 否则可以创建 20 个、删掉再继续创建。等小时桶过期后由 sweep 清理。
    ...(params.kind === 'permanent' ? [releaseMailboxQuota(params.id)] : []),
  ]
  await db.batch(statements as never)
}

/** 只清理不再关联有效邮箱的历史配额和过期的别名邮箱小时桶。 */
export async function sweepMailboxQuota(): Promise<void> {
  await db.batch([
    db.run(sql`
      delete from mailbox_quota
      where kind = 'permanent'
        and not exists (select 1 from mailbox where mailbox.id = mailbox_quota.mailbox_id)
        and sent_at < ${Math.floor((Date.now() - 10 * 60_000) / 1000)}
    `),
    db.run(sql`
      delete from mailbox_quota
      where kind = 'temp' and hour_bucket <> ${quotaHourBucket()}
    `),
  ])
}
