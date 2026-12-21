import { eq, sql } from 'drizzle-orm'

import { db } from '#/db/client'
import {
  account,
  apikey,
  blockEntry,
  dailyUsage,
  inboundRule,
  levelUpgradeRedemption,
  mailbox,
  mailboxQuota,
  message,
  outboundRequest,
  passkey,
  pushChannel,
  session,
  spamDecision,
  spamFilter,
  telegramBindCode,
  telegramLink,
  telegramPush,
  user,
  userActivity,
} from '#/db/schema'
import { AppError } from '#/server/errors'
import { emptyPurgeCounters, purgeMessages } from '#/server/mail/purge'

/**
 * 注销账号的数据清理。
 *
 * 三条硬约束：
 *
 *   1. **不依赖 ON DELETE CASCADE**。libSQL 连接池里只有首个连接执行过
 *      `PRAGMA foreign_keys=ON`，远程 Turso 也不保证（见 `db/client.ts`）。
 *      依赖级联会让 user 行没了、正文与附件行还在，等于「注销了但数据还在」。
 *   2. **先删邮件，再删邮箱，最后删 user**。邮件的正文/附件/对象存储/全文索引
 *      由 `purgeMessages` 一并处理；顺序反了就拿不到 `storage_key`，附件二进制
 *      会永久滞留在 bucket 里。
 *   3. **邮箱地址会被立即释放**。这里不做墓碑化：墓碑的意义是「原主人还能在冷却期
 *      内找回」，而账号已经不存在，没有可找回的主体。地址重新可注册是注销的应有
 *      语义，调用方需在 UI 上说清楚。
 */

/**
 * 单次注销最多清理的邮件批数（每批 500 封）。
 * 超出的部分不删 user 行，直接报冲突让用户重试：宁可多一次请求，
 * 也不要留下「user 已删、邮件还在」的孤儿数据。
 */
const ACCOUNT_MESSAGE_MAX_CHUNKS = 200

export interface PurgeAccountResult {
  /** 已删除的邮件数 */
  messages: number
  /** 已删除的邮箱数 */
  mailboxes: number
  /** 对象存储里已清理的附件数 */
  attachments: number
}

/**
 * 永久删除一个账号及其全部数据。
 *
 * 调用方必须先完成身份校验（会话 + 密码 + 三次确认），本函数只负责删数据。
 */
export async function purgeUserAccount(
  userId: string,
): Promise<PurgeAccountResult> {
  const counters = emptyPurgeCounters()

  const messages = await purgeMessages(eq(message.userId, userId), counters, {
    maxChunks: ACCOUNT_MESSAGE_MAX_CHUNKS,
  })

  // 邮件没清完就停手：此时 user 行还在，用户重试一次就能继续。
  const left = (
    await db
      .select({ count: sql<number>`count(*)` })
      .from(message)
      .where(eq(message.userId, userId))
  ).at(0)
  if (Number(left?.count ?? 0) > 0) {
    throw new AppError(
      'conflict',
      '该账号的邮件量较大，本次未清理完，请稍后重试注销',
      409,
    )
  }

  const boxes = (
    await db
      .select({ count: sql<number>`count(*)` })
      .from(mailbox)
      .where(eq(mailbox.userId, userId))
  ).at(0)

  // 顺序即依赖顺序：先清引用 mailbox / user 的从表，最后删 user。
  await db.batch([
    db.delete(mailboxQuota).where(eq(mailboxQuota.userId, userId)),
    db.delete(mailbox).where(eq(mailbox.userId, userId)),
    db.delete(blockEntry).where(eq(blockEntry.userId, userId)),
    db.delete(inboundRule).where(eq(inboundRule.userId, userId)),
    db.delete(dailyUsage).where(eq(dailyUsage.userId, userId)),
    db.delete(outboundRequest).where(eq(outboundRequest.userId, userId)),
    // 反垃圾配置含加密的第三方 API Key，必须显式删除（不依赖级联）
    db.delete(spamFilter).where(eq(spamFilter.userId, userId)),
    // 决策模型处理记录同样显式删除
    db.delete(spamDecision).where(eq(spamDecision.userId, userId)),
    db.delete(telegramPush).where(eq(telegramPush.userId, userId)),
    db.delete(telegramLink).where(eq(telegramLink.userId, userId)),
    db.delete(telegramBindCode).where(eq(telegramBindCode.userId, userId)),
    // pushoo 推送通道含加密 Token，同样显式删除
    db.delete(pushChannel).where(eq(pushChannel.userId, userId)),
    // 升级码兑换台账没有 onDelete 规则，留着会让 user 删除失败
    db
      .delete(levelUpgradeRedemption)
      .where(eq(levelUpgradeRedemption.userId, userId)),
    db.delete(passkey).where(eq(passkey.userId, userId)),
    db.delete(apikey).where(eq(apikey.referenceId, userId)),
    // 操作日志随账号一起删除；管理员审计日志仍按自己的保留期留存
    db.delete(userActivity).where(eq(userActivity.userId, userId)),
    db.delete(session).where(eq(session.userId, userId)),
    db.delete(account).where(eq(account.userId, userId)),
    db.delete(user).where(eq(user.id, userId)),
  ])

  return {
    messages,
    mailboxes: Number(boxes?.count ?? 0),
    attachments: counters.storageObjectsDeleted,
  }
}
