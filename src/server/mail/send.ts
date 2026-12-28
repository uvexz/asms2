import { createHash } from 'node:crypto'

import { and, desc, eq, isNotNull, lt, or, sql } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import { ftsInsert } from '#/server/mail/fts'
import {
  firstMessageId,
  lowerKeys,
  normalizeMessageId,
  threadKeyFor,
} from '#/server/mail/thread'
import {
  attachment,
  mailbox,
  message,
  messageBody,
  outboundRequest,
} from '#/db/schema'
import { AppError, logError, safeErrorLog } from '#/server/errors'
import { recordUserActivity } from '#/server/activity'
import { publishUserEvent } from '#/server/events/bus'
import { resolveUserCapabilitiesById } from '#/server/levels'
import { ProviderError } from '#/server/providers'
import type { OutboundMessage } from '#/server/providers'
import type { SessionUser } from '#/server/auth/guards'
import { getSiteSettings } from '#/server/settings'
import { parseAddressList } from '#/lib/email-address'
import type { ParsedAddress } from '#/lib/email-address'

import { makeSnippet, sanitizeEmailHtml, textToHtml } from './content'
import { getMailboxOrThrow } from './mailbox'
import { resolveSendProviderForDomain } from './provider-config'
import type { ResolvedProvider } from './provider-config'
import { refundSendQuota, reserveSendQuota, usageDateFor } from './quota'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/
const CONTENT_TYPE_RE =
  /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i
const MAX_ATTACHMENTS = 3
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
/** to + cc + bcc 去重后的总人数上限；配额按封计，必须限制单封的扇出 */
const MAX_RECIPIENTS = 20
const MAX_DISPATCH_ATTEMPTS = 5
const QUOTA_FAILURE = 'quota_reservation_failed'
/** 明确未受理、可安全用同一幂等键重试的服务商失败 */
const RETRYABLE_FAILURE_PREFIX = 'retryable:'

export interface SendMailInput {
  fromMailboxId: string
  /** 与第一次提交完全相同的幂等键；缺省时服务端生成并随首次结果返回。 */
  idempotencyKey?: string
  /** 回复的本站邮件 ID：带上 In-Reply-To / References 归入同一会话 */
  inReplyTo?: string
  /**
   * 发件通道：默认按 'panel'（用户面板）处理（fail-safe）。
   * Agent 邮箱仅允许 `channel: 'api'` 发信；面板 server fn 与 Telegram 回复不传即为 panel。
   */
  channel?: 'api' | 'panel' | 'telegram'
  to: string | string[]
  cc?: string | string[]
  bcc?: string | string[]
  subject?: string
  text?: string
  html?: string
  attachments?: {
    /** 来自客户端载荷，运行期可能缺失，由 sendMail 内部逐项校验 */
    filename?: string
    content?: string
    contentType?: string
  }[]
}

interface StoredAttachment {
  filename: string
  contentType?: string
  contentId?: string
  /** 新数据只存大小;旧数据可能还带 content,用于兼容读取 */
  size?: number
  content?: string
}

type StoredOutboundMessage = Omit<OutboundMessage, 'attachments'> & {
  attachments?: StoredAttachment[]
}

export interface SendMailOptions {
  /** 调用方已按 user.id 读取过的发件邮箱，避免路由与 service 各查一次 */
  box?: typeof mailbox.$inferSelect
  /** Serverless waitUntil：提供后 best-effort 活动日志交给后台托管，不阻塞响应 */
  background?: (task: Promise<unknown>) => void
}

async function logSendActivity(
  task: Promise<void>,
  options: SendMailOptions,
): Promise<void> {
  if (options.background) {
    try {
      options.background(task.catch(() => undefined))
      return
    } catch {
      // 托管失败时退回同步等待，不能丢日志
    }
  }
  await task.catch(() => undefined)
}

export interface SendMailResult {
  id: string
  providerMessageId: string
  subject: string
  to: string[]
  idempotencyKey: string
  replayed?: boolean
}

type StoredOutboundRequest = typeof outboundRequest.$inferSelect

function assertAddressFormat(list: ParsedAddress[]) {
  for (const item of list) {
    if (!EMAIL_RE.test(item.address)) {
      throw new AppError('validation_failed', `收件地址不合法：${item.address}`)
    }
  }
}

function assertRecipients(
  to: ParsedAddress[],
  cc: ParsedAddress[],
  bcc: ParsedAddress[],
) {
  if (to.length === 0) {
    throw new AppError('validation_failed', '请填写收件人')
  }
  assertAddressFormat(to)
  assertAddressFormat(cc)
  assertAddressFormat(bcc)

  const unique = new Set(
    [...to, ...cc, ...bcc].map((item) => item.address.toLowerCase()),
  )
  if (unique.size > MAX_RECIPIENTS) {
    throw new AppError(
      'validation_failed',
      `收件人、抄送、密送合计最多 ${MAX_RECIPIENTS} 个`,
    )
  }
}

/** 去掉路径分隔符与控制字符，避免服务商或收件端把文件名当路径解释 */
function sanitizeFilename(name: string): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '_')
    .trim()
    .slice(0, 200)
  return cleaned || 'attachment'
}

function normalizeContentType(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  if (!CONTENT_TYPE_RE.test(trimmed)) {
    throw new AppError('validation_failed', `附件类型不合法：${trimmed}`)
  }
  return trimmed.toLowerCase()
}

/**
 * 同一原始键在数据库里按邮箱命名空间化，避免两个邮箱使用同名键互相冲突；
 * 对外仍返回原始键，客户端重试时原值照传即可。
 */
export function outboundIdempotencyKey(key: string, mailboxId: string): string {
  return `user/${mailboxId}/${createHash('sha256').update(key).digest('hex').slice(0, 40)}`
}

function storableOutbound(outbound: OutboundMessage): StoredOutboundMessage {
  return {
    ...outbound,
    attachments: outbound.attachments?.map((item) => ({
      filename: item.filename,
      contentType: item.contentType,
      contentId: item.contentId,
      size: Math.ceil((item.content.length * 3) / 4),
    })),
  }
}

function requestFingerprint(input: {
  userId: string
  mailboxId: string
  outbound: OutboundMessage
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        userId: input.userId,
        mailboxId: input.mailboxId,
        from: input.outbound.from,
        to: input.outbound.to,
        cc: input.outbound.cc,
        bcc: input.outbound.bcc,
        replyTo: input.outbound.replyTo,
        headers: input.outbound.headers,
        subject: input.outbound.subject,
        text: input.outbound.text,
        html: input.outbound.html,
        attachments: input.outbound.attachments,
      }),
    )
    .digest('hex')
}

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : '内部错误').slice(0, 500)
}

function uncertainError(requestId: string, detail?: string): AppError {
  return new AppError(
    'send_uncertain',
    detail ??
      `发送结果尚未确认，系统保留了原请求。请使用相同幂等键查询或重试，不要重新创建邮件（请求 ${requestId}）`,
    503,
  )
}

async function findRequestByKey(
  key: string,
): Promise<StoredOutboundRequest | undefined> {
  return (
    await db
      .select()
      .from(outboundRequest)
      .where(eq(outboundRequest.idempotencyKey, key))
      .limit(1)
  ).at(0)
}

async function findRequestById(
  id: string,
): Promise<StoredOutboundRequest | undefined> {
  return (
    await db
      .select()
      .from(outboundRequest)
      .where(eq(outboundRequest.id, id))
      .limit(1)
  ).at(0)
}

/** 原子抢占首次派发：只有 pending 且未超尝试上限的请求能进入 processing。 */
async function claimDispatch(
  request: StoredOutboundRequest,
): Promise<StoredOutboundRequest | null> {
  const now = new Date()
  const rows = await db
    .update(outboundRequest)
    .set({
      status: 'processing',
      attempts: sql`${outboundRequest.attempts} + 1`,
      error: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(outboundRequest.id, request.id),
        eq(outboundRequest.status, 'pending'),
        lt(outboundRequest.attempts, MAX_DISPATCH_ATTEMPTS),
      ),
    )
    .returning()
  return rows[0] ?? null
}

/** 明确拒绝时先标记 failed，再用一次 CAS 领取退款资格，避免重复退款。 */
async function failWithRefund(
  request: StoredOutboundRequest,
  user: SessionUser,
  error: string,
): Promise<void> {
  const marked = await db
    .update(outboundRequest)
    .set({ status: 'failed', error, updatedAt: new Date() })
    .where(
      and(
        eq(outboundRequest.id, request.id),
        eq(outboundRequest.status, 'processing'),
      ),
    )
    .returning({ id: outboundRequest.id })
  if (marked.length === 0) return

  if (!request.quotaReserved) return
  const won = await db
    .update(outboundRequest)
    .set({ quotaReserved: false })
    .where(
      and(
        eq(outboundRequest.id, request.id),
        eq(outboundRequest.quotaReserved, true),
      ),
    )
    .returning({ id: outboundRequest.id })
  if (won.length === 0) return
  try {
    await refundSendQuota(user.id, request.usageDate)
  } catch (refundError) {
    // 退款失败时把资格放回，交给 sweep 对账；不能吞掉请求记录里的标记。
    await db
      .update(outboundRequest)
      .set({
        quotaReserved: true,
        error: `${error}；配额退款失败：${safeError(refundError)}`,
      })
      .where(eq(outboundRequest.id, request.id))
    throw refundError
  }
}

async function messageExists(messageId: string): Promise<boolean> {
  return Boolean(
    (
      await db
        .select({ id: message.id })
        .from(message)
        .where(eq(message.id, messageId))
        .limit(1)
    ).at(0),
  )
}

/**
 * 服务商已经受理后的本地完成阶段。此函数绝不调用服务商，
 * 因此可安全地由同键请求、进程重启后的恢复流程反复调用。
 */
async function finalizeAcceptedRequest(
  request: StoredOutboundRequest,
  rawKey: string,
): Promise<SendMailResult> {
  const providerMessageId = request.providerMessageId
  if (!providerMessageId) {
    throw uncertainError(request.id)
  }

  const payload = JSON.parse(request.payloadJson) as StoredOutboundMessage
  const messageId = request.id
  const now = new Date()

  const buildSuccessUpdate = () =>
    db
      .update(outboundRequest)
      .set({
        status: 'succeeded',
        messageId,
        providerMessageId,
        error: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(outboundRequest.id, request.id),
          sql`${outboundRequest.status} in ('submitted','uncertain')`,
        ),
      )

  const storedAttachments = payload.attachments ?? []
  // 本地邮件、binding 附件、邮箱时间戳与 succeeded 状态同一 batch 提交：
  // 既原子落库，又把原来的「预查 messageExists + 单独 UPDATE succeeded」两次往返省掉。
  const statements = [
    db.insert(message).values({
      id: messageId,
      userId: request.userId,
      mailboxId: request.mailboxId,
      direction: 'outbound',
      folder: 'sent',
      providerConfigId: request.providerConfigId,
      providerMessageId,
      internetMessageId: payload.headers?.['Message-ID'] ?? null,
      threadKey: payload.headers
        ? threadKeyFor(
            payload.subject,
            payload.from.address,
            lowerKeys(payload.headers),
          )
        : null,
      fromName: payload.from.name ?? null,
      fromAddress: payload.from.address,
      toJson: JSON.stringify(payload.to.map((item) => item.address)),
      ccJson:
        (payload.cc?.length ?? 0) > 0
          ? JSON.stringify(payload.cc?.map((item) => item.address))
          : null,
      bccJson:
        (payload.bcc?.length ?? 0) > 0
          ? JSON.stringify(payload.bcc?.map((item) => item.address))
          : null,
      replyToJson: JSON.stringify(
        payload.replyTo?.map((item) => item.address) ?? [],
      ),
      subject: payload.subject,
      snippet: makeSnippet(payload.text ?? ''),
      status: 'sent',
      isRead: true,
      isStarred: false,
      hasAttachments: storedAttachments.length > 0,
      attachmentCount: storedAttachments.length,
      size:
        new TextEncoder().encode(payload.html ?? payload.text ?? '').length +
        storedAttachments.reduce(
          (sum, item) =>
            sum +
            (item.size ??
              (item.content ? Math.ceil((item.content.length * 3) / 4) : 0)),
          0,
        ),
      sentAt: now,
      receivedAt: now,
      createdAt: now,
    }),
    db.insert(messageBody).values({
      messageId,
      htmlSanitized: sanitizeEmailHtml(payload.html ?? payload.text ?? ''),
      textBody: payload.text ?? null,
      headersJson: null,
    }),
    ftsInsert({
      messageId,
      userId: request.userId,
      subject: payload.subject,
      fromName: payload.from.name ?? null,
      fromAddress: payload.from.address,
      text: payload.text ?? null,
    }),
    ...storedAttachments.map((item) =>
      db.insert(attachment).values({
        id: idPart(),
        messageId,
        providerAttachmentId: null,
        filename: item.filename,
        contentType: item.contentType ?? 'application/octet-stream',
        size:
          item.size ??
          (item.content ? Math.ceil((item.content.length * 3) / 4) : 0),
        isInline: false,
        contentId: null,
      }),
    ),
    db
      .update(mailbox)
      .set({ lastSentAt: now, updatedAt: now })
      .where(eq(mailbox.id, request.mailboxId)),
    buildSuccessUpdate(),
  ]

  try {
    await db.batch(statements as never)
  } catch (error) {
    // 并发 finalize 时另一个请求已经原子写入同一 message（batch 冲突会整体回滚）：确认后继续完成状态即可。
    if (!(await messageExists(messageId))) {
      await db
        .update(outboundRequest)
        .set({ error: safeError(error), updatedAt: new Date() })
        .where(eq(outboundRequest.id, request.id))
      throw uncertainError(
        request.id,
        '邮件已由服务商受理，但本地记录尚未完成；请用相同幂等键重试',
      )
    }
    await buildSuccessUpdate()
  }

  publishUserEvent(request.userId, {
    type: 'send.changed',
    requestId: request.id,
    status: 'succeeded',
  })

  return {
    id: messageId,
    providerMessageId,
    subject: payload.subject,
    to: payload.to.map((item) => item.address),
    idempotencyKey: rawKey,
  }
}

/** 只认当前用户自己的邮件；找不到或没有 Message-ID 时按新会话发出 */
async function replyHeaders(
  userId: string,
  parentId: string | undefined,
): Promise<Record<string, string>> {
  if (!parentId) return {}
  const parent = (
    await db
      .select({ mid: message.internetMessageId, threadKey: message.threadKey })
      .from(message)
      .where(and(eq(message.id, parentId), eq(message.userId, userId)))
      .limit(1)
  ).at(0)
  const mid = normalizeMessageId(parent?.mid)
  if (!mid) return {}
  const root = firstMessageId(parent?.threadKey)
  return {
    'In-Reply-To': mid,
    References: root && root !== mid ? `${root} ${mid}` : mid,
  }
}

/**
 * Agent 邮箱仅能通过 `/api/v1/send`（`channel='api'`）发信。
 * 缺省按面板通道处理，避免新的非 API 调用点漏传参数时绕过限制。
 */
export function assertAgentSendChannel(
  mailboxKind: string,
  channel: 'api' | 'panel' | 'telegram' = 'panel',
): void {
  if (mailboxKind === 'agent' && channel !== 'api') {
    throw new AppError('forbidden', 'Agent 邮箱仅支持通过 API 发信', 403)
  }
}

async function dispatchSendMail(
  user: SessionUser,
  input: SendMailInput,
  options: SendMailOptions = {},
): Promise<SendMailResult> {
  const preloadedBox =
    options.box &&
    options.box.id === input.fromMailboxId &&
    options.box.userId === user.id
      ? options.box
      : undefined
  const [settings, box, caps] = await Promise.all([
    getSiteSettings(),
    preloadedBox
      ? Promise.resolve(preloadedBox)
      : getMailboxOrThrow(user.id, input.fromMailboxId),
    // 额度、发件与附件权限一律按 user.id 从数据库解析：不依赖调用方
    // 是否把 levelId / 个人覆盖值带全
    resolveUserCapabilitiesById(user.id),
  ])

  assertAgentSendChannel(box.kind, input.channel)
  if (!caps.allowSend) {
    throw new AppError('forbidden', '当前等级不允许发信', 403)
  }
  if (box.kind === 'temp' && !settings.allowTempSend) {
    throw new AppError('forbidden', '别名邮箱不支持发信', 403)
  }

  const to = parseAddressList(input.to)
  const cc = parseAddressList(input.cc)
  const bcc = parseAddressList(input.bcc)
  assertRecipients(to, cc, bcc)

  const subject = (input.subject ?? '').trim() || '(无主题)'
  const text = input.text?.trim() ? input.text : undefined
  if (!text && !input.html) {
    throw new AppError('validation_failed', '邮件内容不能为空')
  }

  const rawAttachments = input.attachments ?? []
  if (rawAttachments.length > 0 && !caps.allowSendAttachments) {
    throw new AppError('forbidden', '当前等级不支持发送附件', 403)
  }
  if (rawAttachments.length > MAX_ATTACHMENTS) {
    throw new AppError('validation_failed', `附件最多 ${MAX_ATTACHMENTS} 个`)
  }
  const attachments = rawAttachments.map((item) => {
    const content = (item.content ?? '').replace(/\s+/g, '')
    if (!content || content.length % 4 !== 0 || !BASE64_RE.test(content)) {
      throw new AppError('validation_failed', '附件内容必须是合法的 base64')
    }
    return {
      filename: sanitizeFilename(String(item.filename ?? '')),
      content,
      contentType: normalizeContentType(item.contentType),
    }
  })

  let attachmentBytes = 0
  for (const item of attachments) {
    const bytes = Math.ceil((item.content.length * 3) / 4)
    attachmentBytes += bytes
    if (bytes > MAX_ATTACHMENT_BYTES) {
      throw new AppError('validation_failed', '单个附件不能超过 10MB')
    }
  }
  if (attachmentBytes > MAX_ATTACHMENT_BYTES) {
    throw new AppError('validation_failed', '附件总大小不能超过 10MB')
  }

  const rawKey = input.idempotencyKey?.trim() || randomKey(box.id)
  if (rawKey.length < 8 || rawKey.length > 200 || /\s/.test(rawKey)) {
    throw new AppError('validation_failed', '幂等键长度或格式不正确')
  }
  const idempotencyKey = outboundIdempotencyKey(rawKey, box.id)
  const html = input.html ?? textToHtml(text ?? '')
  const threadHeaders = await replyHeaders(user.id, input.inReplyTo)
  const domainPart = box.address.split('@')[1] ?? 'localhost'
  // 由幂等键派生，重试时 Message-ID 不变
  const outboundMessageId = `<${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)}@${domainPart}>`
  const outbound: OutboundMessage = {
    from: {
      address: box.address,
      // 发件名取主邮箱配置的 displayName；未配置或为空时回退到用户昵称
      name: box.displayName?.trim() || user.name,
    },
    to,
    cc,
    bcc,
    replyTo: [{ address: box.address }],
    headers: { 'Message-ID': outboundMessageId, ...threadHeaders },
    subject,
    text,
    html,
    attachments,
    idempotencyKey,
  }
  const requestHash = requestFingerprint({
    userId: user.id,
    mailboxId: box.id,
    outbound,
  })

  // 额度已在入口处按 user.id 解析，这里直接使用同一份能力
  const limit = caps.dailySendLimit
  const usageDate = usageDateFor(settings.timezone)

  let resolvedForNewInsert: ResolvedProvider | null = null

  for (let pass = 0; pass < 2; pass += 1) {
    let request: StoredOutboundRequest | null =
      (await findRequestByKey(idempotencyKey)) ?? null

    if (!request) {
      // 只有真正要新建请求时才解析服务商；恢复已受理请求不需要它，
      // 因此重放即使遇到域名后来停发也能直接返回原结果。
      const resolved = await resolveSendProviderForDomain(box.domainId)
      const inserted = await db
        .insert(outboundRequest)
        .values({
          id: idPart(),
          idempotencyKey,
          requestHash,
          userId: user.id,
          mailboxId: box.id,
          providerConfigId: resolved.config.id,
          // 附件正文不落库:只保留恢复本地消息所需的元数据
          payloadJson: JSON.stringify(storableOutbound(outbound)),
          status: 'pending',
          attempts: 0,
          usageDate,
          quotaReserved: false,
        })
        .onConflictDoNothing()
        .returning()
      // 唯一键冲突后立刻同库读取，必然能读到另一请求写入的行。
      request = inserted[0] ?? (await findRequestByKey(idempotencyKey))!
      resolvedForNewInsert = inserted[0] ? resolved : null
    }

    if (request.userId !== user.id) {
      throw new AppError('conflict', '幂等键已被其他账号使用', 409)
    }
    if (request.requestHash !== requestHash) {
      throw new AppError(
        'conflict',
        '该幂等键已用于另一份邮件内容，不能复用',
        409,
      )
    }

    switch (request.status) {
      case 'succeeded':
        return {
          id: request.messageId ?? request.id,
          providerMessageId: request.providerMessageId ?? '',
          subject,
          to: to.map((item) => item.address),
          idempotencyKey: rawKey,
          replayed: true,
        }

      case 'failed':
        if (
          request.error?.startsWith(RETRYABLE_FAILURE_PREFIX) &&
          !request.providerMessageId &&
          !request.quotaReserved
        ) {
          if (request.attempts >= MAX_DISPATCH_ATTEMPTS) {
            throw new AppError(
              'provider_error',
              '服务商持续限流,本次发送已停止;请稍后重新创建邮件',
              502,
            )
          }
          await db
            .update(outboundRequest)
            .set({ status: 'pending', error: null, updatedAt: new Date() })
            .where(
              and(
                eq(outboundRequest.id, request.id),
                eq(outboundRequest.status, 'failed'),
              ),
            )
          continue
        }
        if (
          request.error === QUOTA_FAILURE &&
          !request.providerMessageId &&
          !request.quotaReserved
        ) {
          // 从未外呼、也从未扣额：删掉这条占位，让同一键在配额恢复后重新开始。
          await db
            .delete(outboundRequest)
            .where(
              and(
                eq(outboundRequest.id, request.id),
                eq(outboundRequest.status, 'failed'),
              ),
            )
          continue
        }
        throw new AppError(
          'provider_error',
          request.error ?? '服务商已拒绝发送',
          502,
        )

      case 'uncertain':
        if (!request.providerMessageId) {
          throw uncertainError(request.id)
        }
        return finalizeAcceptedRequest(request, rawKey)

      case 'submitted':
        return finalizeAcceptedRequest(request, rawKey)

      case 'processing': {
        // 其他请求正在派发。短暂等待，避免把“仍在进行”误报为已发送。
        for (let poll = 0; poll < 20; poll += 1) {
          await new Promise((resolve) => setTimeout(resolve, 50))
          const latest = await findRequestById(request.id)
          if (!latest) throw new AppError('internal', '发送请求丢失', 500)
          if (latest.status !== 'processing') {
            return dispatchSendMail(user, {
              ...input,
              idempotencyKey: rawKey,
            })
          }
        }
        throw uncertainError(
          request.id,
          '邮件仍在发送中，请稍后用相同幂等键查询结果；不要重新创建邮件',
        )
      }

      case 'pending': {
        const claimed = await claimDispatch(request)
        if (!claimed) {
          const latest = await findRequestById(request.id)
          if (latest && latest.status !== 'pending') {
            request = latest
            pass -= 1
            continue
          }
          throw uncertainError(
            request.id,
            '发送请求正在处理，请稍后用相同幂等键查询结果',
          )
        }

        // 先解析服务商再扣配额：配置错误不应消耗当天额度。
        let resolved: ResolvedProvider
        try {
          // 刚为本请求新建的占位直接复用本次解析结果（不重复查 provider_config）；
          // 历史占位或重试仍重新解析域名策略，不能沿用过期的 providerConfigId。
          const currentProvider =
            resolvedForNewInsert &&
            resolvedForNewInsert.config.id === claimed.providerConfigId
              ? resolvedForNewInsert
              : await resolveSendProviderForDomain(box.domainId)
          resolvedForNewInsert = null
          if (currentProvider.config.id !== claimed.providerConfigId) {
            throw new AppError(
              'conflict',
              '域名的发信服务商已变更，请重新创建邮件',
              409,
            )
          }
          resolved = currentProvider
        } catch (error) {
          await db
            .update(outboundRequest)
            .set({
              status: 'pending',
              error: safeError(error),
              // 配置错误没有外呼,不应消耗派发尝试次数
              attempts: sql`case when ${outboundRequest.attempts} > 0 then ${outboundRequest.attempts} - 1 else 0 end`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(outboundRequest.id, claimed.id),
                eq(outboundRequest.status, 'processing'),
              ),
            )
          throw error instanceof AppError
            ? error
            : new AppError('provider_error', '服务商配置不可用', 503)
        }

        const reserved = await reserveSendQuota(user.id, limit, usageDate)
        if (!reserved) {
          await db
            .update(outboundRequest)
            .set({
              status: 'failed',
              error: QUOTA_FAILURE,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(outboundRequest.id, claimed.id),
                eq(outboundRequest.status, 'processing'),
              ),
            )
          throw new AppError(
            'quota_exceeded',
            `今日发件额度已用完（${limit} 封/天）`,
            429,
          )
        }
        const chargedRows = await db
          .update(outboundRequest)
          .set({
            quotaReserved: true,
            // 跨日恢复的 pending 请求要按实际扣额的日期退款
            usageDate,
            updatedAt: new Date(),
          })
          .where(eq(outboundRequest.id, claimed.id))
          .returning()
        const charged = chargedRows[0] ?? claimed

        let providerMessageId: string
        try {
          const result = await resolved.provider.send(
            outbound,
            resolved.runtime,
          )
          providerMessageId = result.providerMessageId
        } catch (error) {
          // 429/408 表示服务商明确没有受理,可以退款并用同一幂等键重试;
          // 超时、5xx、网络错误可能已被受理,仍进入 uncertain 禁止自动重发。
          if (
            error instanceof ProviderError &&
            (error.httpStatus === 429 || error.httpStatus === 408)
          ) {
            await failWithRefund(
              charged,
              user,
              `${RETRYABLE_FAILURE_PREFIX}${safeError(error)}`,
            )
            throw new AppError(
              'provider_retryable',
              `服务商暂时限流,请稍后用相同幂等键重试:${error.message}`,
              503,
            )
          }
          if (error instanceof ProviderError && !error.retryable) {
            await failWithRefund(charged, user, safeError(error))
            throw new AppError(
              'provider_error',
              `发送失败：${error.message}`,
              502,
            )
          }
          // 超时、5xx、429、网络错误或适配器内部异常：结果未知，禁止自动重发。
          await db
            .update(outboundRequest)
            .set({
              status: 'uncertain',
              error: safeError(error),
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(outboundRequest.id, claimed.id),
                eq(outboundRequest.status, 'processing'),
              ),
            )
          throw uncertainError(claimed.id)
        }

        const submitted = await db
          .update(outboundRequest)
          .set({
            status: 'submitted',
            providerMessageId,
            error: null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(outboundRequest.id, claimed.id),
              eq(outboundRequest.status, 'processing'),
            ),
          )
          .returning()
        if (submitted.length === 0) {
          throw uncertainError(
            claimed.id,
            '服务商已返回消息 ID，但本地状态未能保存；请用相同幂等键重试',
          )
        }
        return finalizeAcceptedRequest(submitted[0], rawKey)
      }

      default:
        throw new AppError('internal', '未知的发送请求状态', 500)
    }
  }

  throw new AppError(
    'quota_exceeded',
    `今日发件额度已用完（${limit} 封/天）`,
    429,
  )
}

/**
 * 用户发信的对外入口：在原有流程外包一层活动日志。
 *
 * 日志只记主题、收件人与错误摘要，不落正文；写入失败由 recordUserActivity 兜底，
 * 不会改变发送结果。幂等重放没有生成新邮件，不重复记录。
 */
export async function sendMail(
  user: SessionUser,
  input: SendMailInput,
  options: SendMailOptions = {},
): Promise<SendMailResult> {
  try {
    const result = await dispatchSendMail(user, input, options)
    if (!result.replayed) {
      await logSendActivity(
        recordUserActivity(user.id, 'mail.send', {
          messageId: result.id,
          subject: result.subject.slice(0, 200),
          to: result.to.slice(0, 20),
        }),
        options,
      )
    }
    return result
  } catch (error) {
    const safe = safeErrorLog(error)
    await logSendActivity(
      recordUserActivity(user.id, 'mail.send_failed', {
        subject: (input.subject ?? '').trim().slice(0, 200) || null,
        error: safe.message,
        code: safe.code ?? null,
      }),
      options,
    )
    throw error
  }
}

function randomKey(mailboxId: string): string {
  return `send/${mailboxId}/${idPart()}`
}

/** API 客户端可凭同键查询状态；只允许查询当前用户的请求。 */
export interface UncertainSendView {
  requestId: string
  mailboxId: string
  mailboxAddress: string
  subject: string | null
  to: string[]
  error: string | null
  attempts: number
  updatedAt: number
}

/**
 * 用户侧「待确认的发件」列表。
 *
 * uncertain 代表服务商可能已受理，系统不会自动重发；这里只把请求暴露出来，
 * 让用户能发现「Sent 里没有但额度已扣」的情况，而不是 90 天后被 sweep 静默删除。
 */
export async function listUncertainSends(
  userId: string,
  limit = 20,
): Promise<UncertainSendView[]> {
  const rows = await db
    .select({
      id: outboundRequest.id,
      mailboxId: outboundRequest.mailboxId,
      mailboxAddress: mailbox.address,
      payloadJson: outboundRequest.payloadJson,
      error: outboundRequest.error,
      attempts: outboundRequest.attempts,
      updatedAt: outboundRequest.updatedAt,
    })
    .from(outboundRequest)
    .innerJoin(
      mailbox,
      and(
        eq(mailbox.id, outboundRequest.mailboxId),
        eq(mailbox.userId, userId),
      ),
    )
    .where(
      and(
        eq(outboundRequest.userId, userId),
        eq(outboundRequest.status, 'uncertain'),
      ),
    )
    .orderBy(desc(outboundRequest.updatedAt))
    .limit(limit)

  return rows.map((row) => {
    let subject: string | null = null
    let to: string[] = []
    try {
      const payload = JSON.parse(row.payloadJson) as {
        subject?: string
        to?: { address?: string }[]
      }
      subject = payload.subject ?? null
      to = (payload.to ?? [])
        .map((item) => item.address)
        .filter((item): item is string => Boolean(item))
    } catch {
      // 历史载荷损坏时只丢展示字段，不影响列表
    }
    return {
      requestId: row.id,
      mailboxId: row.mailboxId,
      mailboxAddress: row.mailboxAddress,
      subject,
      to,
      error: row.error,
      attempts: row.attempts,
      updatedAt: row.updatedAt.getTime(),
    }
  })
}

export async function getOutboundRequestStatus(
  userId: string,
  idempotencyKey: string,
  mailboxId: string,
) {
  const row = (
    await db
      .select()
      .from(outboundRequest)
      .where(
        and(
          eq(
            outboundRequest.idempotencyKey,
            outboundIdempotencyKey(idempotencyKey, mailboxId),
          ),
          eq(outboundRequest.userId, userId),
          eq(outboundRequest.mailboxId, mailboxId),
        ),
      )
      .limit(1)
  ).at(0)
  if (!row) throw new AppError('not_found', '发送请求不存在', 404)
  return {
    id: row.messageId,
    requestId: row.id,
    status: row.status,
    providerMessageId: row.providerMessageId,
    error:
      row.status === 'uncertain'
        ? '发送结果待确认，请核对服务商后再决定是否重试'
        : row.error,
    attempts: row.attempts,
    updatedAt: row.updatedAt.getTime(),
  }
}

/**
 * sweep 恢复通道：把「服务商已受理、但本地邮件还没落库」的请求补完成。
 *
 * `finalizeAcceptedRequest` 不调用服务商，只按 payload 写 message/body/附件，
 * 因此可以安全重放。`submitted` 是发送成功后写下的状态；如果进程在本地落库前
 * 中断，这一行会一直停留，用户 Sent 里没有邮件但额度已扣。
 */
export async function recoverAcceptedSends(limit = 50): Promise<number> {
  const cutoff = new Date(Date.now() - 60_000)
  const rows = await db
    .select()
    .from(outboundRequest)
    .where(
      and(
        or(
          eq(outboundRequest.status, 'submitted'),
          and(
            eq(outboundRequest.status, 'uncertain'),
            isNotNull(outboundRequest.providerMessageId),
          ),
        ),
        lt(outboundRequest.updatedAt, cutoff),
      ),
    )
    .limit(limit)

  let recovered = 0
  for (const row of rows) {
    try {
      await finalizeAcceptedRequest(row, row.idempotencyKey)
      recovered += 1
    } catch (error) {
      logError('[send] recover accepted request failed:', error)
    }
  }
  return recovered
}
