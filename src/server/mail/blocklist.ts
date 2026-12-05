import { and, desc, eq, ne, or, sql } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import { blockEntry, message } from '#/db/schema'
import { parseAddress, splitMailboxAddress } from '#/lib/email-address'
import { AppError, isUniqueConstraintError } from '#/server/errors'
import { escapeLike } from '#/server/sql'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

/** 单用户黑名单条数上限：够用，又不至于让列表与收件校验失控 */
export const MAX_BLOCK_ENTRIES = 500

export type BlockKind = 'address' | 'domain'

export interface BlockEntryView {
  id: string
  kind: BlockKind
  value: string
  createdAt: number
}

export interface AddBlockEntryResult {
  entry: BlockEntryView
  /** false 表示规则已存在：重复拉黑按幂等处理，不报错 */
  created: boolean
  /** 本次移入回收站的存量邮件数 */
  trashedCount: number
}

/**
 * 主机名：至少两段标签，仅小写字母 / 数字 / 连字符。
 * 限定字符集后 value 不会含 LIKE 通配符，域名匹配可以安全地下推到 SQL。
 * 国际化域名需先转成 punycode（xn--…）再填。
 */
const DOMAIN_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

/** 归一化并校验用户输入：地址全小写；域名去 @ 前缀与末尾点后全小写 */
export function normalizeBlockValue(kind: BlockKind, input: string): string {
  if (kind === 'domain') {
    const value = input
      .trim()
      .toLowerCase()
      .replace(/^@+/, '')
      .replace(/\.+$/, '')
    if (!DOMAIN_PATTERN.test(value)) {
      throw new AppError('validation_failed', '域名格式不正确', 400)
    }
    return value
  }

  const { address } = parseAddress(input)
  const { localPart, domain } = splitMailboxAddress(address)
  // parseAddress 只做拆分，不拦多地址串与空白：这里必须挡住，否则
  // "a@b.com, c@d.com" 会被当成一个合法地址存进黑名单，永远匹配不到任何邮件
  if (
    !localPart ||
    !domain ||
    !DOMAIN_PATTERN.test(domain) ||
    /[\s,;<>"]/.test(address) ||
    address.split('@').length !== 2
  ) {
    throw new AppError('validation_failed', '邮箱地址格式不正确', 400)
  }
  return address
}

function toView(row: typeof blockEntry.$inferSelect): BlockEntryView {
  return {
    id: row.id,
    kind: row.kind,
    value: row.value,
    createdAt: row.createdAt.getTime(),
  }
}

/**
 * 收件链路的黑名单判定：地址精确命中，或发件域名命中。
 * 走 (user_id, kind, value) 唯一索引，单次查询即可。
 */
export async function isSenderBlocked(
  userId: string,
  fromAddress: string,
): Promise<boolean> {
  const address = parseAddress(fromAddress).address
  if (!address) return false

  const { domain } = splitMailboxAddress(address)
  const matches = [
    and(eq(blockEntry.kind, 'address'), eq(blockEntry.value, address)),
  ]
  if (domain) {
    matches.push(
      and(eq(blockEntry.kind, 'domain'), eq(blockEntry.value, domain)),
    )
  }

  const rows = await db
    .select({ id: blockEntry.id })
    .from(blockEntry)
    .where(and(eq(blockEntry.userId, userId), or(...matches)))
    .limit(1)

  return rows.length > 0
}

export async function listBlockEntries(
  userId: string,
): Promise<BlockEntryView[]> {
  const rows = await db
    .select()
    .from(blockEntry)
    .where(eq(blockEntry.userId, userId))
    .orderBy(desc(blockEntry.createdAt), desc(blockEntry.id))
    .limit(MAX_BLOCK_ENTRIES)

  return rows.map(toView)
}

/**
 * 拉黑时把该发件人已有的收件全部移入回收站（不硬删，按回收站保留期清理）。
 * 只动 inbound：发件箱里的邮件 fromAddress 是自己的邮箱，不该被误伤。
 */
async function trashMessagesFromSender(
  userId: string,
  kind: BlockKind,
  value: string,
): Promise<number> {
  const sender =
    kind === 'address'
      ? eq(message.fromAddress, value)
      : sql`lower(${message.fromAddress}) like ${`%@${escapeLike(value)}`} escape '\\'`

  const result = await db
    .update(message)
    .set({ folder: 'trash', trashedAt: new Date() })
    .where(
      and(
        eq(message.userId, userId),
        eq(message.direction, 'inbound'),
        ne(message.folder, 'trash'),
        sender,
      ),
    )

  return Number(result.rowsAffected)
}

export async function addBlockEntry(
  userId: string,
  input: { kind: BlockKind; value: string },
): Promise<AddBlockEntryResult> {
  const value = normalizeBlockValue(input.kind, input.value)
  const match = and(
    eq(blockEntry.userId, userId),
    eq(blockEntry.kind, input.kind),
    eq(blockEntry.value, value),
  )

  let row = (await db.select().from(blockEntry).where(match).limit(1)).at(0)
  let created = false

  if (!row) {
    const countRows = await db
      .select({ count: sql<number>`count(*)` })
      .from(blockEntry)
      .where(eq(blockEntry.userId, userId))
    if (Number(countRows[0]?.count ?? 0) >= MAX_BLOCK_ENTRIES) {
      throw new AppError(
        'validation_failed',
        `黑名单最多 ${MAX_BLOCK_ENTRIES} 条，请先解除部分规则`,
        400,
      )
    }

    try {
      const inserted = await db
        .insert(blockEntry)
        .values({
          id: idPart(),
          userId,
          kind: input.kind,
          value,
          createdAt: new Date(),
        })
        .returning()
      row = inserted[0]
      created = true
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error
      // 并发下另一个请求先插入了同一条规则：按「已存在」处理
      row = (await db.select().from(blockEntry).where(match).limit(1)).at(0)
      if (!row) throw error
    }
  }

  // 存量清理放在规则落库之后：即使重复拉黑也再扫一次，
  // 把规则生效前刚入库的邮件一并收走，行为与「拉黑」语义一致
  const trashedCount = await trashMessagesFromSender(userId, input.kind, value)

  return { entry: toView(row), created, trashedCount }
}

/** 从邮件详情拉黑：发件人由服务端按邮件归属取，不接受前端传值 */
export async function blockSenderOfMessage(
  userId: string,
  messageId: string,
  kind: BlockKind,
): Promise<AddBlockEntryResult> {
  const row = (
    await db
      .select({
        fromAddress: message.fromAddress,
        direction: message.direction,
      })
      .from(message)
      .where(and(eq(message.id, messageId), eq(message.userId, userId)))
      .limit(1)
  ).at(0)

  if (!row) throw new AppError('not_found', '邮件不存在', 404)
  if (row.direction !== 'inbound') {
    throw new AppError('validation_failed', '只能拉黑收件的发件人', 400)
  }

  const { domain } = splitMailboxAddress(row.fromAddress)
  const value = kind === 'domain' ? domain : row.fromAddress
  if (!value) {
    throw new AppError('validation_failed', '该邮件没有可拉黑的发件域名', 400)
  }

  return addBlockEntry(userId, { kind, value })
}

export async function removeBlockEntry(
  userId: string,
  id: string,
): Promise<{ id: string }> {
  const removed = await db
    .delete(blockEntry)
    .where(and(eq(blockEntry.id, id), eq(blockEntry.userId, userId)))
    .returning({ id: blockEntry.id })

  if (removed.length === 0) {
    throw new AppError('not_found', '黑名单条目不存在', 404)
  }
  return { id }
}
