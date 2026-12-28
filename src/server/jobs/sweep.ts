import { ftsPurgeOrphans } from '#/server/mail/fts'
import { and, eq, inArray, lt, or, sql } from 'drizzle-orm'

import { db, isLocalDatabase } from '#/db/client'
import {
  auditLog,
  dailyUsage,
  powChallenge,
  rateLimit,
  mailbox,
  message,
  outboundRequest,
  session,
  spamDecision,
  telegramBindCode,
  telegramUpdate,
  unroutedMessage,
  userActivity,
  verification,
  webhookEvent,
} from '#/db/schema'
import { logError } from '#/server/errors'
import { getMeta, getSiteSettings, setMeta } from '#/server/settings'
import { runAutoUpgradeSweep } from '#/server/level-upgrade'
import { getLevelsCache } from '#/server/levels-cache'
import { refundSendQuota } from '#/server/mail/quota'
import { recoverAcceptedSends } from '#/server/mail/send'
import {
  softDeleteMailbox,
  sweepMailboxQuota,
} from '#/server/mail/mailbox-quota'
import {
  deleteInChunks,
  emptyPurgeCounters,
  purgeMessages,
} from '#/server/mail/purge'
import type { PurgeCounters } from '#/server/mail/purge'

const TEMP_MAILBOX_BATCH = 100
const DELETED_MAILBOX_BATCH = 100
const USAGE_RETENTION_DAYS = 90
const AUDIT_RETENTION_DAYS = 365
const USER_ACTIVITY_RETENTION_DAYS = 180
const SPAM_DECISION_RETENTION_DAYS = 30
const UNCERTAIN_REQUEST_RETENTION_DAYS = 90
const SWEEP_LEASE_KEY = 'sweep:lease'
const SWEEP_LAST_STARTED_KEY = 'sweep:last_started_at'
const SWEEP_LAST_SUCCESS_KEY = 'sweep:last_success_at'
const SWEEP_LAST_DURATION_KEY = 'sweep:last_duration_ms'
const SWEEP_LAST_STATS_KEY = 'sweep:last_stats'

/**
 * 单飞租约：多实例或上一轮未结束时，避免两个 sweep 重叠。
 * 租约写在 app_meta，值是过期时间（毫秒时间戳）；过期后其他实例可抢占，
 * 进程崩溃不会留下永久锁。
 */
export async function acquireSweepLease(
  ttlMs = 60_000,
  owner = crypto.randomUUID(),
): Promise<string | null> {
  const now = Date.now()
  const expires = now + Math.max(5_000, ttlMs)
  const value = `${owner}|${expires}`
  const result = await db.run(sql`
    insert into app_meta (key, value, updated_at)
    values (${SWEEP_LEASE_KEY}, ${value}, unixepoch())
    on conflict(key) do update set
      value = excluded.value,
      updated_at = unixepoch()
    where case
      when instr(app_meta.value, '|') > 0
        then cast(substr(app_meta.value, instr(app_meta.value, '|') + 1) as integer)
      else cast(app_meta.value as integer)
    end < ${now}
  `)
  return Number(result.rowsAffected) > 0 ? owner : null
}

export async function releaseSweepLease(owner: string): Promise<void> {
  // 只释放自己持有的租约：长时间 sweep 可能已过期并被其他实例接管，
  // 无条件写 0 会把别人的锁清掉，导致第三个实例并发进入。
  await db.run(sql`
    update app_meta set value = '0', updated_at = unixepoch()
    where key = ${SWEEP_LEASE_KEY}
      and value like ${`${owner}|%`}
  `)
}

export interface SweepStats {
  expiredMailboxes: number
  purgedMailboxes: number
  purgedMessages: number
  purgedDeletedMailboxes: number
  purgedDeletedMessages: number
  purgedTrash: number
  purgedUnrouted: number
  purgedEvents: number
  purgedTelegramUpdates: number
  purgedBindCodes: number
  purgedSessions: number
  purgedVerifications: number
  purgedUsage: number
  purgedPowChallenges: number
  purgedRateLimits: number
  purgedAuditLogs: number
  purgedUserActivity: number
  purgedSpamDecisions: number
  purgedStorageObjects: number
  failedStorageObjects: number
  autoUpgraded: number
}

async function optimizePlanner() {
  if (isLocalDatabase) {
    await db.run(sql`pragma optimize`).catch(() => undefined)
    return
  }
  // 远程 Turso 同样会有表统计过期问题，但不适合每分钟跑：用 app_meta 控制每 24h 最多一次。
  // PRAGMA optimize 若不被当前托管版本支持，catch 忽略，不影响 sweep 主流程。
  const lastKey = 'sweep:last_remote_optimize_at'
  const last = Number((await getMeta(lastKey).catch(() => null)) ?? 0)
  const now = Date.now()
  if (now - last < 24 * 3600 * 1000) return
  await db.run(sql`pragma optimize`).catch(() => undefined)
  await setMeta(lastKey, String(now)).catch(() => undefined)
}

/**
 * 每分钟跑一次（外部 cron 打 /api/cron/sweep）。
 * 全部用「先算时间点，再按索引扫」的写法，避免 SQLite 里做时间函数运算。
 */
export async function sweep(): Promise<SweepStats> {
  const startedAt = Date.now()
  await setMeta(SWEEP_LAST_STARTED_KEY, String(startedAt))
  const settings = await getSiteSettings()
  const now = Date.now()
  const counters: PurgeCounters = emptyPurgeCounters()

  const expired = await db
    .update(mailbox)
    .set({ status: 'expired', updatedAt: new Date() })
    .where(
      and(
        eq(mailbox.kind, 'temp'),
        // 停用的别名邮箱同样要过期：否则 address 永远占着唯一索引，
        // 用户自己删不掉（getMailboxOrThrow 对 disabled 返回 403），只能等管理员手动删。
        or(eq(mailbox.status, 'active'), eq(mailbox.status, 'disabled')),
        lt(mailbox.expiresAt, new Date()),
      ),
    )

  const graceCutoff = new Date(now - settings.tempGraceMinutes * 60 * 1000)

  // grace 结束后清空别名邮箱的邮件，但保留邮箱墓碑用于冷却期判断。
  // 每批最多处理 100 个邮箱，避免单次事务过大。
  const staleTemp = await db
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.kind, 'temp'),
        eq(mailbox.status, 'expired'),
        lt(mailbox.expiresAt, graceCutoff),
      ),
    )
    .limit(TEMP_MAILBOX_BATCH)

  let purgedMessages = 0
  if (staleTemp.length > 0) {
    const ids = staleTemp.map((item) => item.id)
    // 先删邮件（含正文/附件），再墓碑化邮箱；本轮没删完的由下方「已删除邮箱」分支继续
    purgedMessages = await purgeMessages(
      inArray(message.mailboxId, ids),
      counters,
    )
    const stale = await db
      .select({ id: mailbox.id, address: mailbox.address })
      .from(mailbox)
      .where(inArray(mailbox.id, ids))
    for (const box of stale) {
      // 本批删不完的邮箱先不墓碑化，下一分钟继续按过期邮箱清理；
      // 否则剩余邮件要等 deleted mailbox 保留期（默认 30 天）才会被清。
      const left = await db
        .select({ id: message.id })
        .from(message)
        .where(eq(message.mailboxId, box.id))
        .limit(1)
      if (left.length > 0) continue
      await softDeleteMailbox({
        id: box.id,
        address: box.address,
        kind: 'temp',
        // 冷却期从墓碑实际写入时刻起算：若回推成 graceCutoff（now - tempGraceMinutes），
        // 一旦 grace >= 冷却时长，地址会在墓碑化瞬间跳过冷却直接可注册。
        deletedAt: new Date(now),
      })
    }
  }

  // 已删除邮箱：保留期与地址冷却期都结束后，先分块清空邮件，再删除墓碑。
  // 有剩余邮件时不删 mailbox，下一分钟继续，避免一次性级联删除过多行。
  const retentionSeconds = settings.deletedMailboxRetentionDays * 24 * 3600
  const tempDeleteCutoff = new Date(
    now - Math.max(retentionSeconds, settings.tempCooldownHours * 3600) * 1000,
  )
  const permanentDeleteCutoff = new Date(
    now -
      Math.max(retentionSeconds, settings.permanentCooldownDays * 24 * 3600) *
        1000,
  )
  const deletedMailboxes = await db
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.status, 'deleted'),
        or(
          and(
            eq(mailbox.kind, 'temp'),
            lt(mailbox.deletedAt, tempDeleteCutoff),
          ),
          and(
            or(eq(mailbox.kind, 'permanent'), eq(mailbox.kind, 'agent')),
            lt(mailbox.deletedAt, permanentDeleteCutoff),
          ),
        ),
      ),
    )
    .limit(DELETED_MAILBOX_BATCH)

  let purgedDeletedMailboxes = 0
  let purgedDeletedMessages = 0
  if (deletedMailboxes.length > 0) {
    const ids = deletedMailboxes.map((item) => item.id)
    purgedDeletedMessages = await purgeMessages(
      inArray(message.mailboxId, ids),
      counters,
    )

    const remaining = await db
      .select({ id: message.id })
      .from(message)
      .where(inArray(message.mailboxId, ids))
      .limit(1)

    if (remaining.length === 0) {
      const removed = await db.delete(mailbox).where(inArray(mailbox.id, ids))
      purgedDeletedMailboxes = Number(removed.rowsAffected)
    }
  }

  // 回收站保留：从移入回收站的时间算起（trashed_at），而不是收信时间
  const trashCutoff = new Date(
    now - settings.trashRetentionDays * 24 * 3600 * 1000,
  )
  const purgedTrash = await purgeMessages(
    and(eq(message.folder, 'trash'), lt(message.trashedAt, trashCutoff))!,
    counters,
  )

  const unroutedCutoff = new Date(
    now - settings.orphanRetentionDays * 24 * 3600 * 1000,
  )
  const purgedUnrouted = await deleteInChunks({
    table: unroutedMessage,
    key: unroutedMessage.id,
    where: or(
      lt(unroutedMessage.createdAt, unroutedCutoff),
      and(
        sql`${unroutedMessage.expiresAt} is not null`,
        lt(unroutedMessage.expiresAt, new Date(now)),
      ),
    )!,
  })

  const eventCutoff = new Date(now - 30 * 24 * 3600 * 1000)
  const purgedEvents = await deleteInChunks({
    table: webhookEvent,
    key: webhookEvent.id,
    where: lt(webhookEvent.receivedAt, eventCutoff),
  })

  // Telegram：update_id 只需保留一天（重推窗口远小于此），绑定码过期一天后回收
  const tgUpdateCutoff = new Date(now - 24 * 3600 * 1000)
  const purgedTelegramUpdates = await deleteInChunks({
    table: telegramUpdate,
    key: telegramUpdate.updateId,
    where: lt(telegramUpdate.createdAt, tgUpdateCutoff),
  })

  const purgedBindCodes = await deleteInChunks({
    table: telegramBindCode,
    key: telegramBindCode.code,
    where: lt(telegramBindCode.createdAt, tgUpdateCutoff),
  })

  // Better Auth 的会话与验证记录不会自动回收，过期后由这里分批清理
  const purgedSessions = await deleteInChunks({
    table: session,
    key: session.id,
    where: lt(session.expiresAt, new Date(now)),
    chunk: 1_000,
  })

  const purgedVerifications = await deleteInChunks({
    table: verification,
    key: verification.id,
    where: lt(verification.expiresAt, new Date(now)),
    chunk: 1_000,
  })

  const usageCutoff = new Date(now - USAGE_RETENTION_DAYS * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10)
  const purgedUsage = await deleteInChunks({
    table: dailyUsage,
    key: dailyUsage.id,
    where: lt(dailyUsage.usageDate, usageCutoff),
    chunk: 1_000,
  })

  // 防重放记录过期即可删；限流计数 1 天没动过的说明早已出了任何窗口
  const purgedPowChallenges = await deleteInChunks({
    table: powChallenge,
    key: powChallenge.salt,
    where: lt(powChallenge.expiresAt, new Date(now)),
    chunk: 1_000,
  })
  const purgedRateLimits = await deleteInChunks({
    table: rateLimit,
    key: rateLimit.id,
    where: lt(rateLimit.lastRequest, now - 24 * 3600 * 1000),
    chunk: 1_000,
  })

  // 发信请求：卡死的派发转 unknown（不自动重发），失败请求补退配额，
  // 已完成/已明确失败的请求保留 7 天作为幂等窗口后清理。
  const dispatchCutoff = new Date(now - 15 * 60 * 1000)
  const stuck = await db
    .select({
      id: outboundRequest.id,
      error: outboundRequest.error,
    })
    .from(outboundRequest)
    .where(
      and(
        eq(outboundRequest.status, 'processing'),
        lt(outboundRequest.updatedAt, dispatchCutoff),
      ),
    )
    .limit(500)
  for (const request of stuck) {
    await db
      .update(outboundRequest)
      .set({
        status: 'uncertain',
        error:
          request.error ??
          '派发超时，服务商可能已受理；请人工对账后再决定是否重发',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(outboundRequest.id, request.id),
          eq(outboundRequest.status, 'processing'),
        ),
      )
  }

  const refundable = await db
    .select({
      id: outboundRequest.id,
      userId: outboundRequest.userId,
      usageDate: outboundRequest.usageDate,
    })
    .from(outboundRequest)
    .where(
      and(
        eq(outboundRequest.status, 'failed'),
        eq(outboundRequest.quotaReserved, true),
      ),
    )
    .limit(500)
  for (const request of refundable) {
    const won = await db
      .update(outboundRequest)
      .set({ quotaReserved: false, updatedAt: new Date() })
      .where(
        and(
          eq(outboundRequest.id, request.id),
          eq(outboundRequest.quotaReserved, true),
        ),
      )
      .returning({ id: outboundRequest.id })
    if (won.length === 0) continue
    try {
      await refundSendQuota(request.userId, request.usageDate)
    } catch (error) {
      // 退款失败时把资格放回，下一轮 sweep 继续重试；否则该请求
      // 再也不会被选中，用户将永久少一封额度。
      await db
        .update(outboundRequest)
        .set({ quotaReserved: true, updatedAt: new Date() })
        .where(eq(outboundRequest.id, request.id))
        .catch(() => undefined)
      logError('[sweep] refund failed:', error)
    }
  }

  // 服务商已受理但本地尚未落库的请求（进程中断）补完成
  await recoverAcceptedSends().catch((error: unknown) => {
    logError('[sweep] recover accepted sends failed:', error)
  })

  const requestRetentionCutoff = new Date(now - 7 * 24 * 3600 * 1000)
  await db.run(sql`
    delete from outbound_request
    where status in ('succeeded', 'failed')
      and updated_at < ${Math.floor(requestRetentionCutoff.getTime() / 1000)}
  `)

  // uncertain 代表可能已受理,保留更久供人工对账;90 天后仍无结论则归档删除。
  const uncertainCutoff = new Date(
    now - UNCERTAIN_REQUEST_RETENTION_DAYS * 24 * 3600 * 1000,
  )
  await db.run(sql`
    delete from outbound_request
    where status = 'uncertain'
      and updated_at < ${Math.floor(uncertainCutoff.getTime() / 1000)}
  `)

  const auditCutoff = new Date(now - AUDIT_RETENTION_DAYS * 24 * 3600 * 1000)
  const purgedAuditLogs = await deleteInChunks({
    table: auditLog,
    key: auditLog.id,
    where: lt(auditLog.createdAt, auditCutoff),
    chunk: 1_000,
  })

  const activityCutoff = new Date(
    now - USER_ACTIVITY_RETENTION_DAYS * 24 * 3600 * 1000,
  )
  const purgedUserActivity = await deleteInChunks({
    table: userActivity,
    key: userActivity.id,
    where: lt(userActivity.createdAt, activityCutoff),
    chunk: 1_000,
  })

  // 反垃圾决策记录只用于用户在设置页查看近期判定，保留 30 天足够
  const spamDecisionCutoff = new Date(
    now - SPAM_DECISION_RETENTION_DAYS * 24 * 3600 * 1000,
  )
  const purgedSpamDecisions = await deleteInChunks({
    table: spamDecision,
    key: spamDecision.id,
    where: lt(spamDecision.createdAt, spamDecisionCutoff),
    chunk: 1_000,
  })

  // 孤儿 FTS 清理是全表 anti-join，每分钟跑一次在大库上很贵；
  // 正常情况下 purgeMessages 已同步删索引，这里每小时兜底一次即可。
  const lastFtsPurge = Number((await getMeta('sweep:last_fts_purge_at')) ?? 0)
  if (now - lastFtsPurge > 60 * 60 * 1000) {
    await ftsPurgeOrphans().catch(() => undefined)
    await setMeta('sweep:last_fts_purge_at', String(now)).catch(() => undefined)
  }
  await optimizePlanner()
  await sweepMailboxQuota()

  // 自动升级：配置或数据异常不能影响清理主流程，失败只记日志，下一分钟重试
  const autoUpgraded = await (async () => {
    try {
      return await runAutoUpgradeSweep(await getLevelsCache())
    } catch (error) {
      logError('[sweep] auto upgrade failed:', error)
      return 0
    }
  })()

  const stats: SweepStats = {
    expiredMailboxes: Number(expired.rowsAffected),
    purgedMailboxes: staleTemp.length,
    purgedMessages,
    purgedDeletedMailboxes,
    purgedDeletedMessages,
    purgedTrash,
    purgedUnrouted,
    purgedEvents,
    purgedTelegramUpdates,
    purgedBindCodes,
    purgedSessions,
    purgedVerifications,
    purgedUsage,
    purgedPowChallenges,
    purgedRateLimits,
    purgedAuditLogs,
    purgedUserActivity,
    purgedSpamDecisions,
    purgedStorageObjects: counters.storageObjectsDeleted,
    failedStorageObjects: counters.storageObjectsFailed,
    autoUpgraded,
  }

  const finishedAt = Date.now()
  await Promise.all([
    setMeta(SWEEP_LAST_SUCCESS_KEY, String(finishedAt)),
    setMeta(SWEEP_LAST_DURATION_KEY, String(finishedAt - startedAt)),
    setMeta(SWEEP_LAST_STATS_KEY, JSON.stringify(stats)).catch(() => undefined),
  ]).catch(() => undefined)
  return stats
}
