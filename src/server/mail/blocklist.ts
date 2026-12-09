import { and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import { blockEntry, inboundRule, message } from '#/db/schema'
import { parseAddress, splitMailboxAddress } from '#/lib/email-address'
import { AppError, isUniqueConstraintError } from '#/server/errors'
import { escapeLike } from '#/server/sql'

import {
  DOMAIN_PATTERN,
  decideInboundPlacement,
  detectBlockKind,
  domainSuffixes,
  matchesSender,
  normalizeDomain,
  normalizePattern,
} from './blocklist-match'
import type {
  BlockKind,
  InboundPlacement,
  InboundRuleAction,
} from './blocklist-match'

export type { BlockKind, InboundRuleAction } from './blocklist-match'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

/** 单用户黑名单条数上限：够用，又不至于让列表与收件校验失控 */
export const MAX_BLOCK_ENTRIES = 500
/** 单用户收件规则上限：每封收件都要逐条匹配 */
export const MAX_INBOUND_RULES = 100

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

export interface InboundRuleView {
  id: string
  matchKind: BlockKind
  matchValue: string
  subjectContains: string | null
  action: InboundRuleAction
  createdAt: number
}

/**
 * 归一化并校验用户输入：地址全小写；域名去 @ 前缀与末尾点后全小写（匹配含子域名）；
 * 通配串全小写、合并连续 *。
 */
export function normalizeBlockValue(kind: BlockKind, input: string): string {
  if (kind === 'domain') {
    const value = normalizeDomain(input)
    if (!value) throw new AppError('validation_failed', '域名格式不正确', 400)
    return value
  }
  if (kind === 'pattern') {
    const value = normalizePattern(input)
    if (!value) {
      throw new AppError(
        'validation_failed',
        '通配规则格式不正确：仅支持字母、数字、. - _ + @ 与 *，且不能只有通配符',
        400,
      )
    }
    return value
  }

  const { address } = parseAddress(input)
  const { localPart, domain } = splitMailboxAddress(address)
  // parseAddress 只做拆分，不拦多地址串与空白：这里必须挡住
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
 * 收件链路的黑名单判定：地址精确、发件域名及其父域名走唯一索引；
 * 通配规则数量有限（受总条数上限约束），取出后用安全的 glob 匹配。
 */
export async function isSenderBlocked(
  userId: string,
  fromAddress: string,
): Promise<boolean> {
  const address = parseAddress(fromAddress).address.toLowerCase()
  if (!address) return false

  const { domain } = splitMailboxAddress(address)
  const matches = [
    and(eq(blockEntry.kind, 'address'), eq(blockEntry.value, address)),
  ]
  if (domain) {
    matches.push(
      and(
        eq(blockEntry.kind, 'domain'),
        inArray(blockEntry.value, domainSuffixes(domain)),
      ),
    )
  }

  const rows = await db
    .select({ id: blockEntry.id })
    .from(blockEntry)
    .where(and(eq(blockEntry.userId, userId), or(...matches)))
    .limit(1)
  if (rows.length > 0) return true

  const patterns = await db
    .select({ value: blockEntry.value })
    .from(blockEntry)
    .where(and(eq(blockEntry.userId, userId), eq(blockEntry.kind, 'pattern')))
    .limit(MAX_BLOCK_ENTRIES)
  return patterns.some((row) =>
    matchesSender({ kind: 'pattern', value: row.value }, address),
  )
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

/** 把归一化后的规则转成 SQL 条件（value 字符集受限，LIKE 统一转义） */
function senderCondition(kind: BlockKind, value: string) {
  const from = sql`lower(${message.fromAddress})`
  if (kind === 'address') return eq(message.fromAddress, value)
  if (kind === 'domain') {
    const escaped = escapeLike(value)
    return sql`(${from} like ${`%@${escaped}`} escape '\\' or ${from} like ${`%@%.${escaped}`} escape '\\')`
  }
  const like = escapeLike(value).replace(/\*/g, '%')
  return sql`${from} like ${like} escape '\\'`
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
  const result = await db
    .update(message)
    .set({ folder: 'trash', trashedAt: new Date() })
    .where(
      and(
        eq(message.userId, userId),
        eq(message.direction, 'inbound'),
        ne(message.folder, 'trash'),
        senderCondition(kind, value),
      ),
    )

  return Number(result.rowsAffected)
}

async function countRows(
  table: typeof blockEntry | typeof inboundRule,
  userId: string,
): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)` })
    .from(table)
    .where(eq(table.userId, userId))
  return Number(rows[0]?.count ?? 0)
}

export async function addBlockEntry(
  userId: string,
  input: { kind?: BlockKind; value: string },
): Promise<AddBlockEntryResult> {
  const kind = input.kind ?? detectBlockKind(input.value)
  const value = normalizeBlockValue(kind, input.value)
  const match = and(
    eq(blockEntry.userId, userId),
    eq(blockEntry.kind, kind),
    eq(blockEntry.value, value),
  )

  let row = (await db.select().from(blockEntry).where(match).limit(1)).at(0)
  let created = false

  if (!row) {
    if ((await countRows(blockEntry, userId)) >= MAX_BLOCK_ENTRIES) {
      throw new AppError(
        'validation_failed',
        `黑名单最多 ${MAX_BLOCK_ENTRIES} 条，请先解除部分规则`,
        400,
      )
    }

    try {
      const inserted = await db
        .insert(blockEntry)
        .values({ id: idPart(), userId, kind, value, createdAt: new Date() })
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

  // 存量清理放在规则落库之后：即使重复拉黑也再扫一次
  const trashedCount = await trashMessagesFromSender(userId, kind, value)

  return { entry: toView(row), created, trashedCount }
}

/** 从邮件详情拉黑：发件人由服务端按邮件归属取，不接受前端传值 */
export async function blockSenderOfMessage(
  userId: string,
  messageId: string,
  kind: 'address' | 'domain',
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

/* ---------------------------------------------------------------- 收件规则 */

function toRuleView(row: typeof inboundRule.$inferSelect): InboundRuleView {
  return {
    id: row.id,
    matchKind: row.matchKind,
    matchValue: row.matchValue,
    subjectContains: row.subjectContains,
    action: row.action,
    createdAt: row.createdAt.getTime(),
  }
}

export async function listInboundRules(
  userId: string,
): Promise<InboundRuleView[]> {
  const rows = await db
    .select()
    .from(inboundRule)
    .where(eq(inboundRule.userId, userId))
    .orderBy(desc(inboundRule.createdAt), desc(inboundRule.id))
    .limit(MAX_INBOUND_RULES)
  return rows.map(toRuleView)
}

export async function addInboundRule(
  userId: string,
  input: {
    match: string
    subjectContains?: string
    action: InboundRuleAction
  },
): Promise<InboundRuleView> {
  const matchKind = detectBlockKind(input.match)
  const matchValue = normalizeBlockValue(matchKind, input.match)
  const subjectContains = input.subjectContains?.trim() || null

  if ((await countRows(inboundRule, userId)) >= MAX_INBOUND_RULES) {
    throw new AppError(
      'validation_failed',
      `收件规则最多 ${MAX_INBOUND_RULES} 条，请先删除部分规则`,
      400,
    )
  }

  const inserted = await db
    .insert(inboundRule)
    .values({
      id: idPart(),
      userId,
      matchKind,
      matchValue,
      subjectContains,
      action: input.action,
      createdAt: new Date(),
    })
    .returning()
  return toRuleView(inserted[0])
}

export async function removeInboundRule(
  userId: string,
  id: string,
): Promise<{ id: string }> {
  const removed = await db
    .delete(inboundRule)
    .where(and(eq(inboundRule.id, id), eq(inboundRule.userId, userId)))
    .returning({ id: inboundRule.id })
  if (removed.length === 0) {
    throw new AppError('not_found', '收件规则不存在', 404)
  }
  return { id }
}

/** ingest 用：取该用户全部规则并决定新邮件落点；查询失败时退回收件箱默认值 */
export async function decideInboundForUser(
  userId: string,
  fromAddress: string,
  subject: string,
): Promise<InboundPlacement> {
  const rules = await db
    .select({
      matchKind: inboundRule.matchKind,
      matchValue: inboundRule.matchValue,
      subjectContains: inboundRule.subjectContains,
      action: inboundRule.action,
    })
    .from(inboundRule)
    .where(eq(inboundRule.userId, userId))
    .limit(MAX_INBOUND_RULES)
  return decideInboundPlacement(rules, { from: fromAddress, subject })
}
