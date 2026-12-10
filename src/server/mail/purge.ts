import { and, inArray, isNotNull, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'

import { db } from '#/db/client'
import { attachment, message, messageBody, telegramPush } from '#/db/schema'
import { logError } from '#/server/errors'
import { ftsDelete } from '#/server/mail/fts'
import { getStorageRow, toS3Settings } from '#/server/storage/config'
import { deleteObject } from '#/server/storage/s3'

/**
 * 邮件清理的公共实现：sweep 与「注销账号」共用同一套删除口径。
 *
 * 为什么单独一个模块：删邮件的顺序是有语义的（先取 storage_key 删对象，再删行），
 * 一旦两处各写一份，总有一处会漏掉附件二进制或全文索引，而这类遗漏在线上只表现
 * 为「存储账单慢慢涨」，很难被功能测试发现。
 */

const CHUNK_SIZE = 2_000
/** 删邮件要按 id 列表同时删三张表，单批不宜过大（SQL 变量个数有限） */
const MESSAGE_CHUNK_SIZE = 500
const MAX_CHUNKS = 20
/** 同时发起的对象删除请求数；再高容易打满服务商限流 */
const STORAGE_DELETE_CONCURRENCY = 8

/** purgeMessages 的副产物计数；跨多次调用累加，由调用方汇总 */
export interface PurgeCounters {
  storageObjectsDeleted: number
  storageObjectsFailed: number
}

export function emptyPurgeCounters(): PurgeCounters {
  return { storageObjectsDeleted: 0, storageObjectsFailed: 0 }
}

/**
 * 每次只取一批主键删除，避免单条 DELETE 长时间占用写锁；
 * 剩余数据由下一轮的调用方（sweep 的下一分钟 / 用户重试）继续清理。
 */
export async function deleteInChunks(params: {
  table: SQLiteTable
  key: SQLiteColumn
  where: SQL
  chunk?: number
  maxChunks?: number
}): Promise<number> {
  const chunk = params.chunk ?? CHUNK_SIZE
  let total = 0

  for (let i = 0; i < (params.maxChunks ?? MAX_CHUNKS); i += 1) {
    const result = await db.run(sql`
      delete from ${params.table}
      where ${params.key} in (
        select ${params.key}
        from ${params.table}
        where ${params.where}
        limit ${chunk}
      )
    `)
    const deleted = Number(result.rowsAffected)
    total += deleted
    if (deleted < chunk) break
  }

  return total
}

/**
 * 清理这批邮件在对象存储里的附件。
 *
 * 必须在删 `attachment` 行之前调用：`storage_key` 只存在行上，行没了就再也找不到
 * 该删哪个对象，附件二进制会永久滞留在 bucket 里（用户删邮件 / 清回收站 / 临时邮箱
 * 到期都不会回收）。
 *
 * 口径：best-effort。删除失败只记日志，不阻塞邮件行的清理 —— 对象存储配置坏了
 * 不该让整条清理卡在同一批数据上反复空转；失败的对象键写进日志供人工回收。
 * 「已删除」也算成功：S3 兼容实现的 DELETE 对不存在的键返回 204，重复清理幂等。
 */
export async function purgeStorageObjects(
  messageIds: string[],
  counters: PurgeCounters,
): Promise<void> {
  const keys = (
    await db
      .select({ key: attachment.storageKey })
      .from(attachment)
      .where(
        and(
          inArray(attachment.messageId, messageIds),
          isNotNull(attachment.storageKey),
        ),
      )
  ).map((row) => row.key as string)
  if (keys.length === 0) return

  // 不看 enabled：管理员关掉附件下载后对象还在，照样要删。
  const row = await getStorageRow()
  const settings = row ? toS3Settings(row) : null
  if (!settings) {
    counters.storageObjectsFailed += keys.length
    logError(
      `[purge] ${keys.length} 个附件对象无法清理：对象存储未配置完整`,
      new Error(keys.slice(0, 5).join(', ')),
    )
    return
  }

  for (let i = 0; i < keys.length; i += STORAGE_DELETE_CONCURRENCY) {
    const slice = keys.slice(i, i + STORAGE_DELETE_CONCURRENCY)
    await Promise.all(
      slice.map((key) =>
        deleteObject(settings, key)
          .then(() => {
            counters.storageObjectsDeleted += 1
          })
          .catch((error: unknown) => {
            counters.storageObjectsFailed += 1
            logError(`[purge] 删除附件对象失败 key=${key}`, error)
          }),
      ),
    )
  }
}

/**
 * 删邮件时显式带上 message_body / attachment / telegram_push，不依赖 ON DELETE CASCADE：
 * libSQL 连接池里只有首个连接执行过 PRAGMA foreign_keys=ON，远程 Turso 也不保证，
 * 依赖级联会让正文（含 html_raw）以孤儿行残留，等于「删了但没删」。
 */
export async function purgeMessages(
  where: SQL,
  counters: PurgeCounters,
  options: { maxChunks?: number } = {},
): Promise<number> {
  let total = 0

  for (let i = 0; i < (options.maxChunks ?? MAX_CHUNKS); i += 1) {
    const rows = await db
      .select({ id: message.id })
      .from(message)
      .where(where)
      .limit(MESSAGE_CHUNK_SIZE)
    if (rows.length === 0) break

    const ids = rows.map((row) => row.id)
    // 先取 storage_key 删对象，再删行
    await purgeStorageObjects(ids, counters)
    await db.batch([
      db.delete(attachment).where(inArray(attachment.messageId, ids)),
      db.delete(messageBody).where(inArray(messageBody.messageId, ids)),
      db.delete(telegramPush).where(inArray(telegramPush.messageId, ids)),
      ftsDelete(ids),
      db.delete(message).where(inArray(message.id, ids)),
    ])
    total += ids.length
    if (ids.length < MESSAGE_CHUNK_SIZE) break
  }

  return total
}
