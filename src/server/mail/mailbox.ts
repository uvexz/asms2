import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import { domain, mailbox } from '#/db/schema'
import { recordUserActivity } from '#/server/activity'
import { AppError, logError } from '#/server/errors'
import { publishUserEvent } from '#/server/events/bus'
import { resolveUserCapabilitiesById } from '#/server/levels'
import type { UserCapabilities } from '#/server/levels'
import { getSiteSettings } from '#/server/settings'
import type { SiteSettings } from '#/server/settings'
import {
  MAILBOX_LIST_LIMIT,
  MAILBOX_SENDER_NAME_MAX_LENGTH,
  PREFIX_MAX_LENGTH,
} from '#/lib/limits'
import { randomNameLocalPart } from '#/lib/name-prefix'

import {
  AGENT_LOCAL_PART_MIN_LENGTH,
  AGENT_LOCAL_PART_PREFIX,
  validateLocalPart,
} from './address'
import {
  isAddressConflict,
  quotaHourBucket,
  releaseMailboxQuota,
  reserveMailboxQuotaOrThrow,
  softDeleteMailbox,
} from './mailbox-quota'
import { deliverWelcomeMessage, isFirstPermanentMailbox } from './welcome'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)
const agentSuffixPart = customAlphabet(
  'abcdefghijklmnopqrstuvwxyz0123456789',
  10,
)

export type MailboxKind = 'permanent' | 'temp' | 'agent'
export type MailboxStatus = 'active' | 'expired' | 'disabled' | 'deleted'

/** 发件名/备注统一归一：去首尾空白，空串视为未配置，截断到列上限。 */
function normalizeDisplayName(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed ? trimmed.slice(0, MAILBOX_SENDER_NAME_MAX_LENGTH) : null
}

export interface MailboxView {
  id: string
  address: string
  localPart: string
  displayName: string | null
  kind: MailboxKind
  status: MailboxStatus
  domainId: string
  domain: string
  expiresAt: number | null
  retained: boolean
  lastReceivedAt: number | null
  createdAt: number
  unreadCount: number
}

function toView(row: {
  id: string
  address: string
  localPart: string
  displayName: string | null
  kind: MailboxKind
  status: MailboxStatus
  domainId: string
  domain: string | null
  expiresAt: Date | null
  retainedAt?: Date | null
  lastReceivedAt: Date | null
  createdAt: Date
  unread: number | string | null
}): MailboxView {
  const now = Date.now()
  const expiresAt = row.expiresAt ? row.expiresAt.getTime() : null
  const retained = row.kind === 'temp' && Boolean(row.retainedAt)
  const status: MailboxStatus =
    row.kind === 'temp' && expiresAt !== null && expiresAt <= now
      ? 'expired'
      : row.status

  return {
    id: row.id,
    address: row.address,
    localPart: row.localPart,
    displayName: row.displayName,
    kind: row.kind,
    status,
    domainId: row.domainId,
    domain: row.domain ?? '',
    expiresAt,
    retained,
    lastReceivedAt: row.lastReceivedAt ? row.lastReceivedAt.getTime() : null,
    createdAt: row.createdAt.getTime(),
    unreadCount: Number(row.unread ?? 0),
  }
}

/**
 * 邮箱可见性：未软删，且不是「未保留且已过期的别名邮箱」。
 *
 * 侧栏列表、邮件列表、邮件详情、写操作（已读 / 星标 / 移动 / 会话）必须共用这一条，
 * 否则会出现「列表里看不到的邮箱，它的邮件却还能被标记已读、在会话里读到」。
 * 调用方需要按 message 过滤而没有 join mailbox 时，用 message.ts 的
 * `visibleMailboxCondition()`（把这条包成 exists 子查询）。
 */
export function visibleMailboxFilter() {
  return and(
    ne(mailbox.status, 'deleted'),
    or(
      ne(mailbox.kind, 'temp'),
      isNotNull(mailbox.retainedAt),
      isNull(mailbox.expiresAt),
      gt(mailbox.expiresAt, new Date()),
    ),
  )!
}

export function encodeMailboxCursor(item: {
  createdAt: number
  id: string
}): string {
  // base64url 不透明编码，避免 id 内含 '_' / ':' 时分隔符切分错误
  return Buffer.from(`${item.createdAt}:${item.id}`, 'utf8').toString(
    'base64url',
  )
}

function parseMailboxCursor(cursor: string): { at: Date; id: string } {
  const decoded = /^[A-Za-z0-9_-]+$/.test(cursor)
    ? Buffer.from(cursor, 'base64url').toString('utf8')
    : ''
  const index = decoded.indexOf(':')
  const ms = index > 0 ? Number(decoded.slice(0, index)) : NaN
  const id = index > 0 ? decoded.slice(index + 1) : ''
  if (!Number.isSafeInteger(ms) || ms <= 0 || !id) {
    throw new AppError('validation_failed', 'cursor 格式不正确', 400)
  }
  return { at: new Date(ms), id }
}

export interface ListMailboxesPageOptions {
  offset?: number
  kind?: MailboxKind
  cursor?: string
  limit?: number
}

/**
 * 邮箱分页列表：上限见 MAILBOX_LIST_LIMIT。
 * 优先使用 `(createdAt, id)` keyset 游标（O(limit) 索引范围扫描，不受深翻页影响）；
 * 兼容旧 offset 参数，返回额外的 nextCursor 供客户端切换到游标分页。
 *
 * 「未保留且已过期的别名邮箱不显示」下推到 SQL，不会在 LIMIT 之后把一页裁短。
 */
export async function listMailboxesPage(
  userId: string,
  options: ListMailboxesPageOptions = {},
): Promise<{ items: MailboxView[]; nextCursor: string | null }> {
  const limit = Math.min(
    Math.max(options.limit ?? MAILBOX_LIST_LIMIT, 1),
    MAILBOX_LIST_LIMIT,
  )
  const cursor = options.cursor ? parseMailboxCursor(options.cursor) : null
  const cursorFilter = cursor
    ? or(
        lt(mailbox.createdAt, cursor.at),
        and(eq(mailbox.createdAt, cursor.at), lt(mailbox.id, cursor.id)),
      )
    : undefined

  const query = db
    .select({
      id: mailbox.id,
      address: mailbox.address,
      localPart: mailbox.localPart,
      displayName: mailbox.displayName,
      kind: mailbox.kind,
      status: mailbox.status,
      domainId: mailbox.domainId,
      domain: domain.hostname,
      expiresAt: mailbox.expiresAt,
      retainedAt: mailbox.retainedAt,
      lastReceivedAt: mailbox.lastReceivedAt,
      createdAt: mailbox.createdAt,
      // 走 message_unread_idx 覆盖索引的子查询：与邮箱列表同一请求返回，省掉一次远程往返
      unread: sql<number>`(select count(*) from "message" where "message"."mailbox_id" = "mailbox"."id" and "message"."folder" = 'inbox' and "message"."is_read" = 0)`,
    })
    .from(mailbox)
    .leftJoin(domain, eq(domain.id, mailbox.domainId))
    .where(
      and(
        eq(mailbox.userId, userId),
        visibleMailboxFilter(),
        options.kind ? eq(mailbox.kind, options.kind) : undefined,
        cursorFilter,
      ),
    )
    .orderBy(desc(mailbox.createdAt), desc(mailbox.id))
    .limit(limit + 1)

  const rows = await (cursor
    ? query
    : query.offset(Math.max(options.offset ?? 0, 0)))
  const hasMore = rows.length > limit
  const sliced = hasMore ? rows.slice(0, limit) : rows
  const items = sliced.map((row) => toView(row))
  const lastRaw = sliced.at(-1)
  const nextCursor =
    hasMore && lastRaw
      ? encodeMailboxCursor({
          createdAt: lastRaw.createdAt.getTime(),
          id: lastRaw.id,
        })
      : null

  return { items, nextCursor }
}

export async function listMailboxes(
  userId: string,
  offset = 0,
  options: { kind?: MailboxKind } = {},
): Promise<MailboxView[]> {
  const page = await listMailboxesPage(userId, {
    offset,
    kind: options.kind,
  })
  return page.items
}

/** 单个邮箱视图（API Key 绑定单邮箱时用，不能先分页再过滤）。 */
export async function getMailboxView(
  userId: string,
  mailboxId: string,
): Promise<MailboxView> {
  const row = (
    await db
      .select({
        id: mailbox.id,
        address: mailbox.address,
        localPart: mailbox.localPart,
        displayName: mailbox.displayName,
        kind: mailbox.kind,
        status: mailbox.status,
        domainId: mailbox.domainId,
        domain: domain.hostname,
        expiresAt: mailbox.expiresAt,
        retainedAt: mailbox.retainedAt,
        lastReceivedAt: mailbox.lastReceivedAt,
        createdAt: mailbox.createdAt,
        unread: sql<number>`(select count(*) from "message" where "message"."mailbox_id" = "mailbox"."id" and "message"."folder" = 'inbox' and "message"."is_read" = 0)`,
      })
      .from(mailbox)
      .leftJoin(domain, eq(domain.id, mailbox.domainId))
      .where(
        and(
          eq(mailbox.id, mailboxId),
          eq(mailbox.userId, userId),
          visibleMailboxFilter(),
        ),
      )
      .limit(1)
  ).at(0)
  if (!row) throw new AppError('not_found', '邮箱不存在', 404)

  return toView(row)
}

export async function getMailboxOrThrow(
  userId: string,
  mailboxId: string,
  options: { allowExpired?: boolean; allowDisabled?: boolean } = {},
) {
  const row = (
    await db
      .select()
      .from(mailbox)
      .where(and(eq(mailbox.id, mailboxId), eq(mailbox.userId, userId)))
      .limit(1)
  ).at(0)

  if (!row || row.status === 'deleted') {
    throw new AppError('not_found', '邮箱不存在', 404)
  }
  if (row.status === 'disabled' && !options.allowDisabled) {
    throw new AppError('forbidden', '该邮箱已被停用', 403)
  }
  if (
    !options.allowExpired &&
    row.kind === 'temp' &&
    row.expiresAt !== null &&
    row.expiresAt.getTime() <= Date.now()
  ) {
    throw new AppError('not_found', '别名邮箱已失效', 410)
  }

  return row
}

function domainCreateCondition(kind: MailboxKind) {
  if (kind === 'temp') return eq(domain.allowTempCreate, true)
  if (kind === 'agent') return eq(domain.allowAgentCreate, true)
  return eq(domain.allowPermanentCreate, true)
}

function allowedDomainsForKind(caps: UserCapabilities, kind: MailboxKind) {
  if (kind === 'temp') return caps.tempDomainIds
  if (kind === 'agent') return caps.agentDomainIds
  return caps.permanentDomainIds
}

async function resolveDomain(
  kind: MailboxKind,
  domainId: string | undefined,
  allowedDomainIds: string[] | null,
) {
  const conditions = [
    eq(domain.status, 'verified'),
    eq(domain.receivingEnabled, true),
    domainCreateCondition(kind),
  ]
  if (domainId) conditions.push(eq(domain.id, domainId))
  // 等级白名单：非 null 时只允许列表内域名；指定 domainId 不在名单内则查不到
  if (allowedDomainIds) conditions.push(inArray(domain.id, allowedDomainIds))

  const rows = await db
    .select()
    .from(domain)
    .where(and(...conditions))
    .orderBy(
      desc(kind === 'temp' ? domain.isDefaultTemp : domain.isDefaultPermanent),
      asc(domain.sortOrder),
      desc(domain.createdAt),
    )
    .limit(1)

  const found = rows.at(0)
  if (!found) {
    const label =
      kind === 'temp' ? '别名邮箱' : kind === 'agent' ? 'Agent 邮箱' : '主邮箱'
    throw new AppError(
      'validation_failed',
      `没有可用于新建${label}的域名，请联系管理员开启`,
      400,
    )
  }
  return found
}

export interface CreateMailboxInput {
  kind: MailboxKind
  localPart: string
  domainId?: string
  displayName?: string
  /** @deprecated 个人配额改由等级解析层统一处理；保留字段兼容旧调用方 */
  mailboxLimit?: number | null
  /** 管理员放行保留前缀（如 admin@），普通用户始终禁止 */
  allowReserved?: boolean
}

/**
 * 读取用户等级与个人覆盖值，交给能力层统一解析。
 * 所有建邮箱入口（面板 / API / Telegram）都会走这里，避免绕过等级限制。
 */
async function capabilitiesForUser(userId: string): Promise<UserCapabilities> {
  return resolveUserCapabilitiesById(userId)
}

/** 外层已解析好的建箱上下文，传入后避免在内部 helper 与 createMailbox 之间重复查库 */
export interface CreateMailboxPrecomputed {
  settings?: SiteSettings
  caps?: UserCapabilities
  targetDomain?: typeof domain.$inferSelect
}

export async function createMailbox(
  userId: string,
  input: CreateMailboxInput,
  precomputed: CreateMailboxPrecomputed = {},
): Promise<MailboxView> {
  const [settings, caps] = await Promise.all([
    precomputed.settings
      ? Promise.resolve(precomputed.settings)
      : getSiteSettings(),
    precomputed.caps
      ? Promise.resolve(precomputed.caps)
      : capabilitiesForUser(userId),
  ])
  const localPart = validateLocalPart(input.localPart, input.kind, settings, {
    minLength:
      input.kind === 'temp'
        ? caps.tempPrefixMin
        : input.kind === 'agent'
          ? AGENT_LOCAL_PART_MIN_LENGTH
          : caps.permanentPrefixMin,
    allowReserved: input.allowReserved,
  })
  const allowedDomainIds = allowedDomainsForKind(caps, input.kind)
  // 关闭域名选择时强制使用站点默认域,API 也不能绕过；外层已解析目标域时直接复用
  const targetDomain =
    precomputed.targetDomain ??
    (await resolveDomain(
      input.kind,
      settings.allowUserDomainChoice ? input.domainId : undefined,
      allowedDomainIds,
    ))

  const now = Date.now()
  const mailboxId = idPart()
  // 主邮箱数取等级解析后的上限；别名邮箱取等级每小时创建数
  const limit =
    input.kind === 'permanent'
      ? caps.permanentMailboxLimit
      : input.kind === 'temp'
        ? caps.tempCreatePerHour
        : caps.agentCreatePerHour
  // 冷却期检查：地址被删除/失效后一段时间内不允许被任何人重新注册。
  // 冷却期按**墓碑自身的类型**计算：永久邮箱墓碑 30 天，不能因为用同一地址
  // 新建别名邮箱就提前释放；反过来临时墓碑也不该阻塞永久地址过久。
  const tempCooldownMs = settings.tempCooldownHours * 3600 * 1000
  const permanentCooldownMs = settings.permanentCooldownDays * 86400 * 1000
  const maxCooldownMs = Math.max(tempCooldownMs, permanentCooldownMs)
  const tombstones = await db
    .select({
      id: mailbox.id,
      kind: mailbox.kind,
      deletedAt: mailbox.deletedAt,
    })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.domainId, targetDomain.id),
        eq(mailbox.localPart, localPart),
        eq(mailbox.status, 'deleted'),
        gt(mailbox.deletedAt, new Date(now - maxCooldownMs)),
      ),
    )
  const tombstoneBlocked = tombstones.some((row) => {
    const deletedAt = row.deletedAt?.getTime()
    if (!deletedAt) return false
    const cooldown = row.kind === 'temp' ? tempCooldownMs : permanentCooldownMs
    return deletedAt > now - cooldown
  })
  if (tombstoneBlocked) {
    throw new AppError('address_taken', '该地址刚被释放，冷却期内不可注册', 409)
  }

  const address = `${localPart}@${targetDomain.hostname}`
  const expiresAt =
    input.kind === 'temp'
      ? new Date(now + settings.tempTtlMinutes * 60 * 1000)
      : null

  await reserveMailboxQuotaOrThrow({
    userId,
    kind: input.kind,
    mailboxId,
    limit,
    hourBucket: quotaHourBucket(now),
  })

  try {
    // 必须在写入前判断:写入后 count 至少为 1,永远拿不到「第一封」的时机
    const firstPermanent =
      input.kind === 'permanent' ? await isFirstPermanentMailbox(userId) : false

    const inserted = await db
      .insert(mailbox)
      .values({
        id: mailboxId,
        userId,
        domainId: targetDomain.id,
        localPart,
        address,
        displayName: normalizeDisplayName(input.displayName),
        kind: input.kind,
        status: 'active',
        expiresAt,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      })
      .returning()

    const row = inserted[0]

    // 欢迎邮件是附加体验:投递失败只记日志,不能让邮箱创建失败
    const welcomed = firstPermanent
      ? await deliverWelcomeMessage({
          userId,
          mailboxId,
          mailboxAddress: address,
          siteName: settings.siteName,
        }).catch((error) => {
          logError('[welcome] deliver failed:', error)
          return false
        })
      : false

    publishUserEvent(userId, { type: 'mailbox.changed', mailboxId })

    await recordUserActivity(userId, 'mailbox.create', {
      mailboxId,
      address,
      kind: input.kind,
      domain: targetDomain.hostname,
    })

    return toView({
      ...row,
      domain: targetDomain.hostname,
      unread: welcomed ? 1 : 0,
    })
  } catch (error) {
    // 地址冲突/写入失败时释放预占，避免占用名额直到下一次 sweep。
    await releaseMailboxQuota(mailboxId).catch(() => undefined)
    if (isAddressConflict(error)) {
      throw new AppError('address_taken', '该地址已被占用', 409)
    }
    throw error
  }
}

/** 归一化调用方传入的域名:去掉 @ 前缀、末尾点与空白,统一小写。 */
function normalizeHostname(input: string): string {
  return input.trim().toLowerCase().replace(/^@+/, '').replace(/\.+$/, '')
}

/** 按主机名找「可用于创建指定类型邮箱」的域名,与 resolveDomain 的准入条件一致。 */
async function resolveDomainByHostname(
  kind: MailboxKind,
  hostname: string,
  allowedDomainIds: string[] | null,
) {
  const conditions = [
    eq(domain.hostname, hostname),
    eq(domain.status, 'verified'),
    eq(domain.receivingEnabled, true),
    domainCreateCondition(kind),
  ]
  if (allowedDomainIds) conditions.push(inArray(domain.id, allowedDomainIds))
  return (
    await db
      .select()
      .from(domain)
      .where(and(...conditions))
      .limit(1)
  ).at(0)
}

export interface CreateTempAliasInput {
  /** 调用方要求的域名(addy.io 的 domain 字段);缺省时使用站点默认别名域。 */
  domain?: string
  /** 仅作备注,写入 displayName,截断到列上限。 */
  description?: string
}

/**
 * 供 addy.io 兼容接口使用:随机前缀创建别名邮箱。
 *
 * 随机地址撞上冷却墓碑/并发占用时重试几次;其余错误(额度、域名不可用、
 * 站点关闭选择等)原样抛给调用方,避免把配额错误伪装成地址冲突。
 */
export async function createTempAlias(
  userId: string,
  input: CreateTempAliasInput = {},
): Promise<MailboxView> {
  const [settings, caps] = await Promise.all([
    getSiteSettings(),
    capabilitiesForUser(userId),
  ])
  const tempDomainIds = caps.tempDomainIds

  const requested = input.domain ? normalizeHostname(input.domain) : ''
  if (input.domain && !requested) {
    throw new AppError('validation_failed', '域名格式不正确')
  }
  let targetDomainId: string
  let resolvedDomain: typeof domain.$inferSelect | undefined
  if (requested) {
    const found = await resolveDomainByHostname(
      'temp',
      requested,
      tempDomainIds,
    )
    if (!found) {
      throw new AppError(
        'validation_failed',
        `域名 ${requested} 当前不可用于创建别名邮箱`,
        400,
      )
    }
    resolvedDomain = found
    if (!settings.allowUserDomainChoice) {
      // 站点关闭域名选择时只接受默认别名域,和面板/Telegram 的规则保持一致。
      const fallback = await resolveDomain('temp', undefined, tempDomainIds)
      if (fallback.hostname !== found.hostname) {
        throw new AppError(
          'validation_failed',
          `站点已关闭域名选择,请使用 ${fallback.hostname}`,
          400,
        )
      }
      resolvedDomain = fallback
    }
    targetDomainId = resolvedDomain.id
  } else {
    resolvedDomain = await resolveDomain('temp', undefined, tempDomainIds)
    targetDomainId = resolvedDomain.id
  }

  const displayName = input.description?.trim().slice(0, 60) || undefined
  // 最短长度取等级能力；脏数据超过 32 位时也不能让生成器抛错
  const tempPrefixMin = Math.min(caps.tempPrefixMin, PREFIX_MAX_LENGTH)

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await createMailbox(
        userId,
        {
          kind: 'temp',
          localPart: randomNameLocalPart({
            minLength: tempPrefixMin,
            maxLength: PREFIX_MAX_LENGTH,
          }),
          domainId: targetDomainId,
          displayName,
        },
        { settings, caps, targetDomain: resolvedDomain },
      )
    } catch (error) {
      if (
        error instanceof AppError &&
        error.code === 'address_taken' &&
        attempt < 4
      ) {
        continue
      }
      throw error
    }
  }

  throw new AppError('address_taken', '生成地址失败,请重试', 409)
}

export interface CreateAgentMailboxInput {
  /** 完整 localPart（agent-xxx）；省略时自动生成 agent- + 10 位随机后缀。 */
  localPart?: string
  domainId?: string
  /** 可选域名主机名（如 mail.example.com）；与 domainId 二选一。 */
  domain?: string
  displayName?: string
}

/**
 * 创建 Agent 邮箱：长期有效，固定 agent- 前缀，受等级 agentCreatePerHour 小时桶限流。
 * 显式传入 localPart 时不做重试（避免把调用方指定的地址悄悄换成随机地址）；
 * 自动生成随机后缀时遇地址占用/冷却墓碑最多重试 5 次。
 */
export async function createAgentMailbox(
  userId: string,
  input: CreateAgentMailboxInput = {},
): Promise<MailboxView> {
  const [settings, caps] = await Promise.all([
    getSiteSettings(),
    capabilitiesForUser(userId),
  ])
  const agentDomainIds = caps.agentDomainIds

  const requested = input.domain ? normalizeHostname(input.domain) : ''
  if (input.domain && !requested) {
    throw new AppError('validation_failed', '域名格式不正确')
  }

  let targetDomainId: string | undefined = input.domainId
  let resolvedDomain: typeof domain.$inferSelect | undefined
  if (requested) {
    const found = await resolveDomainByHostname(
      'agent',
      requested,
      agentDomainIds,
    )
    if (!found) {
      throw new AppError(
        'validation_failed',
        `域名 ${requested} 当前不可用于创建 Agent 邮箱`,
        400,
      )
    }
    if (input.domainId && input.domainId !== found.id) {
      throw new AppError(
        'validation_failed',
        'domain 与 domainId 指向的域名不一致',
      )
    }
    targetDomainId = found.id
    resolvedDomain = found
  }

  if (!settings.allowUserDomainChoice) {
    const fallback = await resolveDomain('agent', undefined, agentDomainIds)
    if (targetDomainId && targetDomainId !== fallback.id) {
      throw new AppError(
        'validation_failed',
        `站点已关闭域名选择,请使用 ${fallback.hostname}`,
        400,
      )
    }
    targetDomainId = fallback.id
    resolvedDomain = fallback
  }

  const explicit = Boolean(input.localPart?.trim())
  const displayName = input.displayName?.trim().slice(0, 60) || undefined

  for (let attempt = 0; attempt < 5; attempt++) {
    const localPart = explicit
      ? input.localPart!.trim()
      : `${AGENT_LOCAL_PART_PREFIX}${agentSuffixPart()}`
    try {
      return await createMailbox(
        userId,
        {
          kind: 'agent',
          localPart,
          domainId: targetDomainId,
          displayName,
        },
        { settings, caps, targetDomain: resolvedDomain },
      )
    } catch (error) {
      if (
        !explicit &&
        error instanceof AppError &&
        error.code === 'address_taken' &&
        attempt < 4
      ) {
        continue
      }
      throw error
    }
  }

  throw new AppError('address_taken', '生成地址失败,请重试', 409)
}

export async function removeMailbox(
  userId: string,
  mailboxId: string,
  preloadedRow?: typeof mailbox.$inferSelect,
) {
  const row =
    preloadedRow &&
    preloadedRow.id === mailboxId &&
    preloadedRow.userId === userId
      ? preloadedRow
      : await getMailboxOrThrow(userId, mailboxId, {
          allowExpired: true,
          // 停用只拦收发，不能拦用户删除自己的邮箱
          allowDisabled: true,
        })
  await softDeleteMailbox({
    id: row.id,
    address: row.address,
    kind: row.kind,
  })
  publishUserEvent(userId, { type: 'mailbox.changed', mailboxId: row.id })

  await recordUserActivity(userId, 'mailbox.delete', {
    mailboxId: row.id,
    address: row.address,
    kind: row.kind,
  })

  return { id: row.id }
}

/**
 * 配置发件名。空值表示恢复默认（发信时使用用户昵称）。
 *
 * 发件名沿用 `mailbox.displayName` 列；别名邮箱的该列是 addy.io 备注，
 * 因此只允许主邮箱与 Agent 邮箱在这里修改。
 */
export async function updateMailboxSenderName(
  userId: string,
  mailboxId: string,
  senderName: string | null,
): Promise<MailboxView> {
  const row = await getMailboxOrThrow(userId, mailboxId, {
    allowExpired: true,
    allowDisabled: true,
  })
  if (row.kind === 'temp') {
    throw new AppError('validation_failed', '别名邮箱不支持配置发件名', 400)
  }
  await db
    .update(mailbox)
    .set({
      displayName: normalizeDisplayName(senderName),
      updatedAt: new Date(),
    })
    .where(and(eq(mailbox.id, row.id), eq(mailbox.userId, userId)))

  publishUserEvent(userId, {
    type: 'mailbox.changed',
    mailboxId: row.id,
  })
  return getMailboxView(userId, row.id)
}

export async function listSelectableDomains(
  kind: MailboxKind,
  userId?: string,
) {
  // 传入 userId 时按等级域名白名单收窄；不传则保持旧行为（兼容内部调用）
  const allowedDomainIds = userId
    ? allowedDomainsForKind(await capabilitiesForUser(userId), kind)
    : null
  const conditions = [
    eq(domain.status, 'verified'),
    eq(domain.receivingEnabled, true),
    domainCreateCondition(kind),
  ]
  if (allowedDomainIds) {
    conditions.push(inArray(domain.id, allowedDomainIds))
  }
  const rows = await db
    .select({
      id: domain.id,
      hostname: domain.hostname,
      isDefaultPermanent: domain.isDefaultPermanent,
      isDefaultTemp: domain.isDefaultTemp,
    })
    .from(domain)
    .where(and(...conditions))
    .orderBy(
      desc(kind === 'temp' ? domain.isDefaultTemp : domain.isDefaultPermanent),
      asc(domain.sortOrder),
      desc(domain.createdAt),
    )
  return rows
}
