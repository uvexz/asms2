import { and, desc, eq, gt, inArray, lt, ne, or, sql } from 'drizzle-orm'

import { db } from '#/db/client'
import { attachment, mailbox, message, messageBody } from '#/db/schema'
import { isAttachmentDownloadEnabled } from '#/server/storage/config'
import { AppError } from '#/server/errors'
import { containsInsensitive } from '#/server/sql'
import { parseAddress } from '#/lib/email-address'
import { ftsMatchIds } from '#/server/mail/fts'
import { publishUserEvent } from '#/server/events/bus'

import { getMailboxOrThrow, visibleMailboxFilter } from './mailbox'
import type { MailboxKind } from './mailbox'
import { parseStoredHeaders } from './content'

export type MessageFolder = 'inbox' | 'sent' | 'trash' | 'spam' | 'archive'
/** 存储 folder + 跨文件夹的虚拟视图 */
export type MessageView = MessageFolder | 'starred' | 'unread'

export interface MessageFilters {
  mailboxId?: string
  /** 限定邮箱类型（API Key 限定 Agent 作用域时使用） */
  mailboxKind?: MailboxKind
  /** 增量拉取：只返回 receivedAt 严格晚于该毫秒时间戳的邮件 */
  after?: number
  folder: MessageView
  q?: string
  cursor?: string
  limit?: number
}

export interface MessageListItem {
  id: string
  mailboxId: string
  mailboxAddress: string
  direction: 'inbound' | 'outbound'
  folder: MessageFolder
  fromName: string | null
  fromAddress: string
  to: string[]
  subject: string | null
  snippet: string | null
  status: string
  isRead: boolean
  isStarred: boolean
  hasAttachments: boolean
  receivedAt: number
  createdAt: number
  /** 会话键；列表按它折叠 */
  threadKey: string | null
  /** 同会话可见邮件数（跨文件夹，不含回收站） */
  threadCount: number
  /** 当前文件夹（及筛选条件）内该会话是否有未读 */
  threadUnread: boolean
}

/**
 * 邮箱软删后其邮件立即从列表/详情/操作中隐藏，保留期后再由 sweep 硬删。
 *
 * 与 listMailboxes / listMessages / getMessage 共用 mailbox.ts 的
 * `visibleMailboxFilter()`：未保留且已过期的别名邮箱，它的邮件同样不能被标记已读、
 * 移动文件夹或在会话里读到。这里包成 exists 子查询，给没有 join mailbox 的写操作用。
 */
function visibleMailboxCondition() {
  return sql`exists (
    select 1 from ${mailbox}
    where ${mailbox.id} = ${message.mailboxId}
      and ${visibleMailboxFilter()}
  )`
}

function parseCursor(cursor?: string): { at: Date; id: string } | null {
  if (!cursor) return null
  const index = cursor.lastIndexOf('_')
  if (index <= 0) return null
  const ms = Number(cursor.slice(0, index))
  const id = cursor.slice(index + 1)
  if (!Number.isFinite(ms) || !id) return null
  return { at: new Date(ms), id }
}

export function encodeCursor(item: { receivedAt: number; id: string }) {
  return `${item.receivedAt}_${item.id}`
}

export async function listMessages(
  userId: string,
  filters: MessageFilters,
): Promise<{ items: MessageListItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(filters.limit ?? 30, 1), 50)
  const isStarredView = filters.folder === 'starred'
  const isUnreadView = filters.folder === 'unread'
  const conditions = [
    eq(message.userId, userId),
    // 与侧栏的 isVisible 对齐：未保留且已过期的别名邮箱不再出现在列表里，
    // 否则会出现「点开一封来自侧栏不存在邮箱的邮件」
    visibleMailboxFilter(),
  ]
  if (isStarredView) {
    conditions.push(eq(message.isStarred, true), ne(message.folder, 'trash'))
  } else if (isUnreadView) {
    conditions.push(eq(message.isRead, false), ne(message.folder, 'trash'))
  } else {
    conditions.push(eq(message.folder, filters.folder as MessageFolder))
  }

  if (filters.mailboxId) {
    conditions.push(eq(message.mailboxId, filters.mailboxId))
  }
  if (filters.mailboxKind) {
    conditions.push(eq(mailbox.kind, filters.mailboxKind))
  }
  if (
    typeof filters.after === 'number' &&
    Number.isFinite(filters.after) &&
    filters.after > 0
  ) {
    conditions.push(gt(message.receivedAt, new Date(filters.after)))
  }

  const q = filters.q?.trim()
  if (q) {
    // 主题/发件人仍走 LIKE（短词也能搜），正文与长词走 FTS
    const ftsIds = ftsMatchIds(userId, q)
    conditions.push(
      or(
        containsInsensitive(sql`coalesce(${message.subject}, '')`, q),
        containsInsensitive(message.fromAddress, q),
        ...(ftsIds ? [inArray(message.id, ftsIds)] : []),
      )!,
    )
  }

  // 按会话分页：先在筛选范围内给每个会话的邮件排名，取最新一封作代表行；
  // 游标作用在代表行上（外层），否则翻页会改变会话代表
  const threadKeyExpr = sql`coalesce(${message.threadKey}, 'id:' || ${message.id})`
  const ranked = db
    .select({
      id: message.id,
      mailboxId: message.mailboxId,
      mailboxAddress: mailbox.address,
      direction: message.direction,
      folder: message.folder,
      fromName: message.fromName,
      fromAddress: message.fromAddress,
      toJson: message.toJson,
      subject: message.subject,
      snippet: message.snippet,
      status: message.status,
      isRead: message.isRead,
      isStarred: message.isStarred,
      hasAttachments: message.hasAttachments,
      threadKey: message.threadKey,
      receivedAt: message.receivedAt,
      createdAt: message.createdAt,
      rn: sql<number>`row_number() over (partition by ${threadKeyExpr} order by ${message.receivedAt} desc, ${message.id} desc)`.as(
        'rn',
      ),
      threadUnread:
        sql<number>`max(case when ${message.isRead} = 0 then 1 else 0 end) over (partition by ${threadKeyExpr})`.as(
          'thread_unread',
        ),
    })
    .from(message)
    // 归属校验并进 join，省掉列表请求前的一次 getMailboxOrThrow 往返
    .innerJoin(
      mailbox,
      and(eq(mailbox.id, message.mailboxId), eq(mailbox.userId, userId)),
    )
    .where(and(...conditions))
    .as('t')

  const outer = [eq(ranked.rn, 1)]
  const cursor = parseCursor(filters.cursor)
  if (cursor) {
    outer.push(
      or(
        lt(ranked.receivedAt, cursor.at),
        and(eq(ranked.receivedAt, cursor.at), lt(ranked.id, cursor.id)),
      )!,
    )
  }

  const rows = await db
    .select({
      id: ranked.id,
      mailboxId: ranked.mailboxId,
      mailboxAddress: ranked.mailboxAddress,
      direction: ranked.direction,
      folder: ranked.folder,
      fromName: ranked.fromName,
      fromAddress: ranked.fromAddress,
      toJson: ranked.toJson,
      subject: ranked.subject,
      snippet: ranked.snippet,
      status: ranked.status,
      isRead: ranked.isRead,
      isStarred: ranked.isStarred,
      hasAttachments: ranked.hasAttachments,
      threadKey: ranked.threadKey,
      threadUnread: ranked.threadUnread,
      receivedAt: ranked.receivedAt,
      createdAt: ranked.createdAt,
    })
    .from(ranked)
    .where(and(...outer))
    .orderBy(desc(ranked.receivedAt), desc(ranked.id))
    .limit(limit + 1)

  const hasMore = rows.length > limit
  const sliced = hasMore ? rows.slice(0, limit) : rows

  // 会话总量单独聚合，别在 select 里写引用派生表的关联子查询：
  // drizzle 对子查询别名列只渲染裸列名，`m2.thread_key = "thread_key"` 会被 SQLite
  // 解析成恒等条件，结果每一行都显示同一个「全站非回收站邮件数」（徽标数字全一样）。
  const threadKeys = [
    ...new Set(
      sliced
        .map((row) => row.threadKey)
        .filter(
          (key): key is string => typeof key === 'string' && key.length > 0,
        ),
    ),
  ]
  const countByThreadKey = new Map<string, number>()
  if (threadKeys.length > 0) {
    const countRows = await db
      .select({
        threadKey: message.threadKey,
        count: sql<number>`count(*)`,
      })
      .from(message)
      .where(
        and(
          eq(message.userId, userId),
          inArray(message.threadKey, threadKeys),
          // 跨文件夹计数，回收站与不可见邮箱不计入，与详情页的会话面板保持一致
          ne(message.folder, 'trash'),
          visibleMailboxCondition(),
        ),
      )
      .groupBy(message.threadKey)
    for (const row of countRows) {
      if (row.threadKey) {
        countByThreadKey.set(row.threadKey, Number(row.count))
      }
    }
  }

  const items: MessageListItem[] = sliced.map((row) => {
    let to: string[] = []
    try {
      to = JSON.parse(row.toJson) as string[]
    } catch {
      to = []
    }
    const receivedAt = row.receivedAt?.getTime() ?? row.createdAt.getTime()

    return {
      id: row.id,
      mailboxId: row.mailboxId,
      mailboxAddress: row.mailboxAddress,
      direction: row.direction,
      folder: row.folder,
      fromName: row.fromName,
      fromAddress: row.fromAddress,
      to,
      subject: row.subject,
      snippet: row.snippet,
      status: row.status,
      isRead: row.isRead,
      isStarred: row.isStarred,
      hasAttachments: row.hasAttachments,
      threadKey: row.threadKey,
      threadCount: row.threadKey
        ? Math.max(countByThreadKey.get(row.threadKey) ?? 1, 1)
        : 1,
      threadUnread: Number(row.threadUnread) === 1,
      receivedAt,
      createdAt: row.createdAt.getTime(),
    }
  })

  const last = items.at(-1)
  // 空结果时补一次归属校验，区分「邮箱不存在」和「这个邮箱没有邮件」
  if (filters.mailboxId && items.length === 0) {
    await getMailboxOrThrow(userId, filters.mailboxId, {
      allowExpired: true,
      allowDisabled: true,
    })
  }
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last) : null,
  }
}

/** Reply-To 存的是原始头字符串数组；解析成可回信的地址，坏数据不阻塞详情。 */
function parseReplyTo(raw: string | null): string[] {
  if (!raw) return []
  try {
    const values = JSON.parse(raw) as unknown
    if (!Array.isArray(values)) return []
    return values
      .map((value) =>
        typeof value === 'string' ? parseAddress(value).address : '',
      )
      .filter((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
  } catch {
    return []
  }
}

export async function getMessage(
  userId: string,
  messageId: string,
  options: { includeHeaders?: boolean } = {},
) {
  const row = (
    await db
      .select({
        message: message,
        // 列表/详情不需要已废弃的 htmlRaw；headersJson 只在显式要求时返回，
        // 避免每封邮件把大段原始头从库里拖出来。
        body: {
          htmlSanitized: messageBody.htmlSanitized,
          textBody: messageBody.textBody,
          headersJson: messageBody.headersJson,
        },
        mailboxAddress: mailbox.address,
        mailboxKind: mailbox.kind,
      })
      .from(message)
      .leftJoin(messageBody, eq(messageBody.messageId, message.id))
      .innerJoin(mailbox, eq(mailbox.id, message.mailboxId))
      .where(
        and(
          eq(message.id, messageId),
          eq(message.userId, userId),
          eq(mailbox.userId, userId),
          visibleMailboxFilter(),
        ),
      )
      .limit(1)
  ).at(0)

  if (!row) throw new AppError('not_found', '邮件不存在', 404)

  const attachments =
    row.message.attachmentCount > 0
      ? await db
          .select()
          .from(attachment)
          .where(eq(attachment.messageId, messageId))
      : []

  const attachmentDownload =
    attachments.length > 0 && (await isAttachmentDownloadEnabled())
  const m = row.message
  return {
    ...m,
    attachmentDownload,
    mailboxAddress: row.mailboxAddress,
    mailboxKind: row.mailboxKind,
    html: row.body?.htmlSanitized ?? null,
    text: row.body?.textBody ?? null,
    to: JSON.parse(m.toJson) as string[],
    cc: m.ccJson ? (JSON.parse(m.ccJson) as string[]) : [],
    bcc: m.bccJson ? (JSON.parse(m.bccJson) as string[]) : [],
    replyTo: parseReplyTo(m.replyToJson),
    receivedAt: m.receivedAt?.getTime() ?? m.createdAt.getTime(),
    createdAt: m.createdAt.getTime(),
    attachments: attachments.map((item) => ({
      id: item.id,
      filename: item.filename,
      contentType: item.contentType,
      size: item.size,
      isInline: item.isInline,
    })),
    ...(options.includeHeaders
      ? {
          headers: parseStoredHeaders(row.body?.headersJson),
        }
      : {}),
  }
}

export async function markRead(
  userId: string,
  messageId: string,
  read: boolean,
) {
  const result = await db
    .update(message)
    .set({ isRead: read })
    .where(
      and(
        eq(message.id, messageId),
        eq(message.userId, userId),
        visibleMailboxCondition(),
      ),
    )
    .returning({ id: message.id })
  if (result.length === 0) throw new AppError('not_found', '邮件不存在', 404)
  publishUserEvent(userId, { type: 'mail.changed', messageId })
}

export interface MessagePatch {
  isRead?: boolean
  isStarred?: boolean
  folder?: MessageFolder
}

export interface UpdateMessageResult {
  mailboxId: string
  /**
   * 该邮箱收件箱的最新未读数；只有影响未读的字段（isRead / folder）变化时才计算。
   * 回绝对值而不是让前端做 ±1：连点、重试、跨端操作都不会把计数算歪。
   */
  unreadCount: number | null
}

/**
 * 一次写操作覆盖已读/星标/移动三种变更，避免 RPC 里串行跑多条 UPDATE。
 */
export async function updateMessage(
  userId: string,
  messageId: string,
  patch: MessagePatch,
): Promise<UpdateMessageResult> {
  const values: MessagePatch = {}
  if (typeof patch.isRead === 'boolean') values.isRead = patch.isRead
  if (typeof patch.isStarred === 'boolean') values.isStarred = patch.isStarred
  if (patch.folder) values.folder = patch.folder
  if (Object.keys(values).length === 0) {
    throw new AppError('validation_failed', '没有需要更新的字段', 400)
  }

  // 回收站保留期按「移入时间」计算：移入时打点，移出时清空
  const trashPatch =
    values.folder === undefined
      ? {}
      : { trashedAt: values.folder === 'trash' ? new Date() : null }

  const result = await db
    .update(message)
    .set({ ...values, ...trashPatch })
    .where(
      and(
        eq(message.id, messageId),
        eq(message.userId, userId),
        visibleMailboxCondition(),
      ),
    )
    .returning({ id: message.id, mailboxId: message.mailboxId })
  if (result.length === 0) throw new AppError('not_found', '邮件不存在', 404)

  const affected = result[0]
  publishUserEvent(userId, {
    type: 'mail.changed',
    messageId,
  })
  const changesUnread =
    values.isRead !== undefined || values.folder !== undefined
  if (!changesUnread) {
    return { mailboxId: affected.mailboxId, unreadCount: null }
  }

  // 与 listMailboxes 的未读口径保持一致：只算收件箱里的未读
  const rows = await db
    .select({ count: sql<number>`count(*)` })
    .from(message)
    .where(
      and(
        eq(message.mailboxId, affected.mailboxId),
        eq(message.folder, 'inbox'),
        eq(message.isRead, false),
      ),
    )

  return {
    mailboxId: affected.mailboxId,
    unreadCount: Number(rows[0]?.count ?? 0),
  }
}

export interface ThreadItem {
  id: string
  direction: 'inbound' | 'outbound'
  folder: MessageFolder
  fromName: string | null
  fromAddress: string
  snippet: string | null
  isRead: boolean
  receivedAt: number
}

/**
 * 同一会话键下当前用户可见的邮件（不含回收站）。
 * 取最近 50 封后按时间正序返回，同时给出总数，避免长会话只看到最旧的一批。
 */
export async function listThread(
  userId: string,
  messageId: string,
): Promise<{ items: ThreadItem[]; total: number }> {
  const base = (
    await db
      .select({ threadKey: message.threadKey })
      .from(message)
      .where(and(eq(message.id, messageId), eq(message.userId, userId)))
      .limit(1)
  ).at(0)
  if (!base?.threadKey) return { items: [], total: 0 }

  const conditions = and(
    eq(message.userId, userId),
    eq(message.threadKey, base.threadKey),
    ne(message.folder, 'trash'),
    visibleMailboxCondition(),
  )

  const totalRow = (
    await db
      .select({ count: sql<number>`count(*)` })
      .from(message)
      .where(conditions)
  ).at(0)

  const rows = await db
    .select({
      id: message.id,
      direction: message.direction,
      folder: message.folder,
      fromName: message.fromName,
      fromAddress: message.fromAddress,
      snippet: message.snippet,
      isRead: message.isRead,
      receivedAt: message.receivedAt,
      createdAt: message.createdAt,
    })
    .from(message)
    .where(conditions)
    // 长会话只保留最近 50 封；先倒序截断，再反转成正序展示
    .orderBy(desc(message.receivedAt), desc(message.id))
    .limit(50)

  const items = rows.reverse().map((row) => ({
    id: row.id,
    direction: row.direction,
    folder: row.folder,
    fromName: row.fromName,
    fromAddress: row.fromAddress,
    snippet: row.snippet,
    isRead: row.isRead,
    receivedAt: (row.receivedAt ?? row.createdAt).getTime(),
  }))

  return { items, total: Number(totalRow?.count ?? items.length) }
}
