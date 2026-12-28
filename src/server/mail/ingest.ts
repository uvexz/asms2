import { and, eq, inArray, sql } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import {
  attachment,
  dailyUsage,
  domain,
  mailbox,
  message,
  messageBody,
  unroutedMessage,
  user,
} from '#/db/schema'
import type {
  InboundContent,
  InboundEventData,
  MailProvider,
  ProviderRuntimeConfig,
} from '#/server/providers'
import { isUniqueConstraintError, logError } from '#/server/errors'
import { publishUserEvent } from '#/server/events/bus'
import { resolveUserCapabilities } from '#/server/levels'
import { getSiteSettings } from '#/server/settings'
import { notifyInboundPush } from '#/server/push/notify'
import { notifyInboundMessage } from '#/server/telegram/notify'
import {
  parseAddress,
  parseAddressList,
  splitMailboxAddress,
} from '#/lib/email-address'

import { getReservedWords } from './address'
import { decideInboundForUser, isSenderBlocked } from './blocklist'
import {
  makeSnippet,
  sanitizeEmailHtml,
  sanitizedHtmlToText,
  serializeHeaders,
} from './content'
import { inboundDiagnostic } from './diagnostic-payload'
import { storeInlineAttachments } from './attachment-store'
import { decideSpamForUser } from './spam'
import type { SpamDecisionInsertStatement } from './spam'
import type { InboundNotificationContext } from './notification-context'
import { ftsInsert } from './fts'
import { threadKeyFor } from './thread'
import { usageDateFor } from './quota'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)
const MAX_INBOUND_HTML_CHARS = 2_000_000
const MAX_INBOUND_TEXT_CHARS = 2_000_000
const MAX_SUBJECT_CHARS = 1_000
const MAX_INBOUND_ATTACHMENTS = 100
const MAX_INBOUND_RECIPIENTS = 100
/**
 * 没有 waitUntil 的运行时（部分托管平台、脚本调用）在响应前最多等推送这么久。
 * Telegram 正常几百毫秒，4 秒足够，又不至于把服务商回调拖到超时。
 */
const NOTIFY_FALLBACK_WAIT_MS = 4_000

export type UnroutedReason =
  | 'unknown'
  | 'expired'
  | 'domain_disabled'
  | 'mailbox_disabled'
  | 'account_disabled'
  | 'provider_mismatch'
  | 'blocked'
  | 'spam'

export type IngestOutcome =
  | { status: 'stored'; messageId: string }
  | { status: 'unrouted'; reason: UnroutedReason }
  | { status: 'duplicate' }

/** 把后台任务交给运行时托管（Serverless 的 waitUntil）；返回即代表已托管 */
export type BackgroundRunner = (task: Promise<unknown>) => void

/** 最多等 task 到 ms，超时后不再阻塞；无论谁先完成都清掉定时器 */
async function waitFor(task: Promise<unknown>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      task,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function recordUnrouted(params: {
  providerConfigId: string
  providerMessageId: string
  from: string
  to: string[]
  subject?: string | null
  reason: UnroutedReason
  payload: InboundEventData
  retentionDays?: number
}) {
  // 已有 (provider_config_id, provider_message_id) 唯一索引：直接冲突忽略，省掉前置 SELECT 往返
  await db
    .insert(unroutedMessage)
    .values({
      id: idPart(),
      providerConfigId: params.providerConfigId,
      providerMessageId: params.providerMessageId,
      fromAddress: params.from,
      toJson: JSON.stringify(params.to),
      subject: params.subject ?? null,
      reason: params.reason,
      // 诊断快照必须脱敏：原始 HTML / 正文 / 附件 base64 不落库
      payloadJson: JSON.stringify(inboundDiagnostic(params.payload)).slice(
        0,
        20_000,
      ),
      createdAt: new Date(),
      expiresAt: new Date(
        Date.now() + (params.retentionDays ?? 7) * 24 * 3600 * 1000,
      ),
    })
    .onConflictDoNothing()
}

/**
 * 收件落库的核心流程。
 * 注意：邮件已被服务商在投递阶段收下，这里做不到"退信"，只能落库或留墓碑。
 */
export async function ingestInbound(params: {
  providerConfigId: string
  provider: MailProvider
  runtime: ProviderRuntimeConfig
  data: InboundEventData
  /**
   * 响应后执行推送。自托管有常驻进程，传不传都能跑完；Serverless 必须在
   * 响应结束前把 Promise 交给 waitUntil，否则实例冻结后推送会被直接丢弃。
   */
  background?: BackgroundRunner
}): Promise<IngestOutcome> {
  const { providerConfigId, provider, runtime } = params
  const settings = await getSiteSettings()

  // Mailtrap 的入站 Webhook 只带 inbox_id / message_id，不带收件人。
  // 缺 to 时先回查正文，用返回的 to 路由；否则整封邮件会被误判为 unrouted。
  let data = params.data
  let prefetched: InboundContent | undefined
  if (data.to.length === 0) {
    prefetched = await provider.getInbound(data.providerMessageId, runtime)
    data = {
      ...data,
      to: prefetched.to ?? [],
      from: data.from || prefetched.from || '',
      subject: data.subject ?? prefetched.subject ?? null,
      receivedAt: data.receivedAt ?? prefetched.receivedAt,
    }
  }

  const recipients = parseAddressList(data.to).slice(0, MAX_INBOUND_RECIPIENTS)
  const addresses = recipients.map((item) => item.address)
  if (addresses.length === 0) {
    await recordUnrouted({
      providerConfigId,
      providerMessageId: data.providerMessageId,
      from: data.from,
      to: [],
      subject: data.subject,
      reason: 'unknown',
      payload: data,
      retentionDays: settings.orphanRetentionDays,
    })
    return { status: 'unrouted', reason: 'unknown' }
  }

  // 保留前缀（postmaster / abuse 等）不允许普通用户注册，
  // 发往这些地址的邮件统一转投同域名的 admin@
  const reservedWords = new Set(getReservedWords(settings))
  const adminFallback = new Map<string, string>()
  for (const item of recipients) {
    const { localPart, domain: mailDomain } = splitMailboxAddress(item.address)
    if (mailDomain && reservedWords.has(localPart)) {
      adminFallback.set(item.address, `admin@${mailDomain}`)
    }
  }

  const lookupAddresses = [
    ...new Set([...addresses, ...adminFallback.values()]),
  ]
  const candidates = await db
    .select({
      mailbox,
      banned: user.banned,
      emailVerified: user.emailVerified,
      levelId: user.levelId,
      mailboxLimit: user.mailboxLimit,
      sendLimit: user.sendLimit,
      domainProviderConfigId: domain.providerConfigId,
      domainReceivingEnabled: domain.receivingEnabled,
      domainStatus: domain.status,
    })
    .from(mailbox)
    .innerJoin(user, eq(user.id, mailbox.userId))
    .leftJoin(domain, eq(domain.id, mailbox.domainId))
    .where(inArray(mailbox.address, lookupAddresses))

  const byAddress = new Map(candidates.map((row) => [row.mailbox.address, row]))
  const nowMs = Date.now()

  // 单个候选不可投递的原因；返回 null 表示可投递。判定顺序与历史单收件人分支一致，
  // 保证「全部候选不可投递」时 unrouted 原因码与旧行为完全兼容。
  const blockReason = (
    row: (typeof candidates)[number],
  ): UnroutedReason | null => {
    const box = row.mailbox
    // 一域一商：只接受域名当前绑定的服务商推来的邮件，
    // 防止共享账号（如 Resend 团队级 Webhook）往本站任意域名注入来信
    if (row.domainProviderConfigId !== providerConfigId) {
      return 'provider_mismatch'
    }
    if (row.domainStatus !== 'verified') return 'domain_disabled'
    if (!row.domainReceivingEnabled) return 'domain_disabled'
    if (box.status === 'disabled' || box.status === 'deleted') {
      return 'mailbox_disabled'
    }
    if (box.status === 'expired') return 'expired'
    if (row.banned) return 'account_disabled'
    if (!row.emailVerified && settings.emailVerificationRequired) {
      return 'account_disabled'
    }
    if (
      box.kind === 'temp' &&
      box.expiresAt !== null &&
      box.expiresAt.getTime() <= nowMs
    ) {
      return 'expired'
    }
    return null
  }

  const unrouted = async (
    reason: UnroutedReason,
    fromOverride?: string,
  ): Promise<IngestOutcome> => {
    await recordUnrouted({
      providerConfigId,
      providerMessageId: data.providerMessageId,
      from: fromOverride ?? data.from,
      to: addresses,
      subject: data.subject,
      reason,
      payload: data,
      retentionDays: settings.orphanRetentionDays,
    })
    return { status: 'unrouted', reason }
  }

  // 同一封信命中多个本站地址时只投第一个「可投递」邮箱，其余记在 to_json。
  // 不能直接用 find(Boolean) 取第一个存在的行：排在前面但已过期（grace 期内未墓碑化）
  // 或被停用的邮箱会把后面有效的本站收件人一起拖进 unrouted。
  const resolved = recipients
    .map((item) => {
      const fallback = adminFallback.get(item.address)
      // 保留前缀统一转投同域名 admin@；admin@ 不存在时不回退去投普通前缀本身。
      if (fallback) return byAddress.get(fallback)
      return byAddress.get(item.address)
    })
    .filter((row) => row !== undefined)
  const matched = resolved.find((row) => blockReason(row) === null)

  if (!matched) {
    const first = resolved.at(0)
    return unrouted(first ? (blockReason(first) ?? 'unknown') : 'unknown')
  }
  const target = matched.mailbox

  // 幂等：同一服务商邮件 ID 只入库一次
  const seen = await db
    .select({ id: message.id })
    .from(message)
    .where(
      and(
        eq(message.providerConfigId, providerConfigId),
        eq(message.providerMessageId, data.providerMessageId),
      ),
    )
    .limit(1)
  if (seen.length > 0) return { status: 'duplicate' }

  // 黑名单：Webhook 已带 from 时先判一次，避免为被拉黑的邮件白拉一次正文。
  // 放在幂等判断之后：已入库的邮件重投时仍按 duplicate 处理，不会再写墓碑。
  const webhookFrom = data.from ? parseAddress(data.from).address : ''
  if (webhookFrom && (await isSenderBlocked(target.userId, webhookFrom))) {
    return unrouted('blocked')
  }

  // Webhook 已带正文的服务商（AhaSend 路由事件）直接用；缺收件人时已经回查过，复用结果
  const content =
    prefetched ??
    data.content ??
    (await provider.getInbound(data.providerMessageId, runtime))
  const headers = content.headers ?? {}
  const rawHtml = (content.html ?? '').slice(0, MAX_INBOUND_HTML_CHARS)
  const sanitized = rawHtml ? sanitizeEmailHtml(rawHtml) : ''
  const plain = (
    content.text ?? (sanitized ? sanitizedHtmlToText(sanitized) : '')
  ).slice(0, MAX_INBOUND_TEXT_CHARS)
  const subject = (data.subject || headers['subject'] || '(无主题)').slice(
    0,
    MAX_SUBJECT_CHARS,
  )
  const from = parseAddress(data.from)
  if (!webhookFrom) {
    // Webhook 没带 from（如 Mailtrap 的入站事件）：正文回查后再判一次黑名单
    const lateFrom = from.address || parseAddress(content.from ?? '').address
    if (lateFrom && (await isSenderBlocked(target.userId, lateFrom))) {
      return unrouted('blocked', lateFrom)
    }
  }
  // 服务商给的时间串非法时退回当前时间，否则入库报错会让服务商无限重投
  const parsedReceivedAt = data.receivedAt ? new Date(data.receivedAt) : null
  const receivedAt =
    parsedReceivedAt && Number.isFinite(parsedReceivedAt.getTime())
      ? parsedReceivedAt
      : new Date()

  // 等级不支持接收附件时，正文照常入库，但附件元数据不落库、不转存。
  const caps = await resolveUserCapabilities({
    levelId: matched.levelId,
    mailboxLimit: matched.mailboxLimit,
    sendLimit: matched.sendLimit,
  })
  const attachmentMetas = caps.allowAttachments
    ? (content.attachments && content.attachments.length > 0
        ? content.attachments
        : (data.attachments ?? [])
      ).slice(0, MAX_INBOUND_ATTACHMENTS)
    : []

  // 收件规则与反垃圾配置互不依赖，并行查询；反垃圾记录延迟到邮件落库后批量写
  const spamStatements: SpamDecisionInsertStatement[] = []
  const flushSpamStatements = async () => {
    if (spamStatements.length === 0) return
    try {
      await db.batch(spamStatements as never)
    } catch (error) {
      // 观测记录失败绝不影响已经落库的邮件
      logError('[ingest] 批量写入反垃圾决策记录失败:', error)
    }
  }

  const [placement, spamAction] = await Promise.all([
    decideInboundForUser(target.userId, from.address, subject),
    decideSpamForUser(
      target.userId,
      {
        from: from.address,
        fromName: from.name ?? null,
        subject,
        text: plain,
      },
      { collectStatement: (stmt) => void spamStatements.push(stmt) },
    ),
  ])
  if (spamAction === 'reject') {
    await flushSpamStatements()
    return unrouted('spam', from.address)
  }
  if (spamAction === 'trash') {
    placement.folder = 'trash'
  } else if (spamAction === 'spam') {
    if (placement.folder !== 'trash') placement.folder = 'spam'
  } else if (spamAction === 'archive' && placement.folder === 'inbox') {
    placement.folder = 'archive'
  }

  const messageId = idPart()
  const attachmentIds = attachmentMetas.map(() => idPart())
  const now = new Date()
  const usageDate = usageDateFor(settings.timezone, receivedAt)
  const snippet = makeSnippet(plain)

  const statements = [
    db.insert(message).values({
      id: messageId,
      userId: target.userId,
      mailboxId: target.id,
      direction: 'inbound',
      folder: placement.folder,
      ...(placement.folder === 'trash' ? { trashedAt: now } : {}),
      providerConfigId,
      providerMessageId: data.providerMessageId,
      internetMessageId: headers['message-id'] ?? null,
      threadKey: threadKeyFor(subject, from.address, headers),
      fromName: from.name ?? null,
      fromAddress: from.address,
      toJson: JSON.stringify(addresses),
      ccJson: data.cc?.length ? JSON.stringify(data.cc) : null,
      bccJson: data.bcc?.length ? JSON.stringify(data.bcc) : null,
      replyToJson: headers['reply-to']
        ? JSON.stringify([headers['reply-to']])
        : null,
      subject,
      snippet,
      status: 'received',
      isRead: placement.isRead,
      isStarred: placement.isStarred,
      hasAttachments: attachmentMetas.length > 0,
      attachmentCount: attachmentMetas.length,
      size: new TextEncoder().encode(sanitized || plain).length,
      receivedAt,
      createdAt: now,
    }),
    db.insert(messageBody).values({
      messageId,
      // 原文不落库:渲染只用净化后的版本,避免规则出现两套
      htmlSanitized: sanitized || null,
      textBody: plain || null,
      headersJson: serializeHeaders(headers),
    }),
    db
      .update(mailbox)
      .set({
        lastReceivedAt: receivedAt,
        // 别名邮箱在考察期内收到首封邮件 → 永久保留
        ...(target.kind === 'temp' && target.retainedAt === null
          ? { expiresAt: null, retainedAt: receivedAt }
          : {}),
        updatedAt: now,
      })
      .where(eq(mailbox.id, target.id)),
    db
      .insert(dailyUsage)
      .values({
        id: idPart(),
        userId: target.userId,
        usageDate,
        sentCount: 0,
        receivedCount: 1,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [dailyUsage.userId, dailyUsage.usageDate],
        set: {
          receivedCount: sql`${dailyUsage.receivedCount} + 1`,
          updatedAt: now,
        },
      }),
  ]

  statements.push(
    ftsInsert({
      messageId,
      userId: target.userId,
      subject,
      fromName: from.name ?? null,
      fromAddress: from.address,
      text: plain || null,
    }) as never,
  )

  if (attachmentMetas.length > 0) {
    statements.push(
      db.insert(attachment).values(
        attachmentMetas.map((item, index) => ({
          id: attachmentIds[index] ?? idPart(),
          messageId,
          providerAttachmentId: item.providerAttachmentId,
          filename: item.filename,
          contentType: item.contentType,
          size: item.size,
          isInline: Boolean(item.contentId),
          contentId: item.contentId ?? null,
        })),
      ) as never,
    )
  }

  try {
    await db.batch(statements as never)
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { status: 'duplicate' }
    }
    throw error
  }

  publishUserEvent(target.userId, {
    type: 'mail.received',
    messageId,
    mailboxId: target.id,
  })

  // 附件转存（内部已并发上传并批量回写）与反垃圾记录批量写并行执行，互不阻塞
  await Promise.all([
    storeInlineAttachments(messageId, attachmentMetas, attachmentIds).catch(
      (error) => {
        logError('[ingest] 附件转存失败:', error)
      },
    ),
    flushSpamStatements(),
  ])

  const notificationContext: InboundNotificationContext = {
    messageId,
    userId: target.userId,
    folder: placement.folder,
    kind: target.kind,
    address: target.address,
    fromName: from.name ?? null,
    fromAddress: from.address,
    subject,
    snippet,
    receivedAtMs: receivedAt.getTime(),
    banned: matched.banned,
    emailVerified: matched.emailVerified,
    levelId: matched.levelId,
    mailboxLimit: matched.mailboxLimit,
    sendLimit: matched.sendLimit,
    bodyPrefix: plain.slice(0, 2000),
  }

  // 通知推送（Telegram + pushoo）是附加能力，失败只记日志，不影响 ingestInbound 的返回值。
  // 直接复用 ingest 已读到的快照，不再各自回查邮件正文与归属。
  // Serverless 平台在响应结束后会冻结实例，裸的 `void promise` 会被丢掉，
  // 所以优先交给调用方注入的 waitUntil 托管；没有 waitUntil 时最多等 4 秒。
  const notification = Promise.allSettled([
    notifyInboundMessage(messageId, notificationContext).catch((error) => {
      logError('[telegram] notify failed after ingest:', error)
    }),
    notifyInboundPush(messageId, notificationContext).catch((error) => {
      logError('[push] notify failed after ingest:', error)
    }),
  ])

  if (params.background) {
    params.background(notification)
  } else {
    await waitFor(notification, NOTIFY_FALLBACK_WAIT_MS)
  }

  return { status: 'stored', messageId }
}
