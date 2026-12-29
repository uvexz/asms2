import { and, eq, gt, lt, or, sql } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import {
  auditLog,
  domain,
  mailbox,
  message,
  providerConfig,
  webhookEndpoint,
  webhookEvent,
} from '#/db/schema'
import { invalidatePublicLoginConfig } from '#/server/auth/public-providers'
import { decryptSecret } from '#/server/crypto/secret-box'
import { AppError, logError } from '#/server/errors'
import { publishUserEvent } from '#/server/events/bus'
import { ingestInbound } from '#/server/mail/ingest'
import type { BackgroundRunner } from '#/server/mail/ingest'
import type { WebhookOutcome } from '#/lib/webhook-log'
import { webhookEventDiagnostic } from '#/server/mail/diagnostic-payload'
import { getProvider } from '#/server/providers'
import type {
  MessageStatus,
  ProviderRuntimeConfig,
  VerifiedWebhookEvent,
} from '#/server/providers'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

/**
 * 处理中的事件停在 received 超过这个时长，视为上次处理中途崩溃（进程重启、超时），
 * 允许服务商重投时重新抢占；入库本身按 providerMessageId 幂等，重跑是安全的。
 */
const STALE_RECEIVED_MS = 5 * 60 * 1000
/** 失败事件的重投上限；超过后转 ignored，避免永久 5xx 拖住服务商队列 */
const MAX_EVENT_ATTEMPTS = 10
/** 投诉自动停用阈值(近 7 天) */
const COMPLAINT_DISABLE_THRESHOLD = 5
const COMPLAINT_WINDOW_MS = 7 * 24 * 3600 * 1000

/** 投递状态只允许单向推进，避免乱序到达的 delivery_delayed 把 delivered 改回 sent */
const STATUS_RANK: Record<string, number> = {
  sent: 1,
  delivered: 2,
  bounced: 3,
  complained: 3,
  failed: 3,
  suppressed: 3,
}

/**
 * 记录因请求体超限而被拒绝的 Webhook。
 *
 * 这类请求在验签/解析之前就失败了，拿不到 event id；但必须留一条可见的
 * webhook_event，否则后台只会看到「服务商说推了、本站没收到」。
 * 只做留痕，不重试、不改变端点统计。
 */
export async function recordOversizeWebhook(input: {
  providerKind: string
  endpointId: string
  headers: Record<string, string | undefined>
  contentLength: number
}): Promise<void> {
  try {
    const row = (
      await db
        .select({ endpoint: webhookEndpoint, config: providerConfig })
        .from(webhookEndpoint)
        .innerJoin(
          providerConfig,
          eq(providerConfig.id, webhookEndpoint.providerConfigId),
        )
        .where(eq(webhookEndpoint.id, input.endpointId))
        .limit(1)
    ).at(0)
    if (!row || !row.endpoint.enabled) return
    if (input.providerKind && input.providerKind !== row.config.kind) return

    // 未验签的请求不能拿攻击者可控 header 生成无限唯一键：按端点 + 5 分钟
    // 桶合并，只留一条「超限」痕迹，避免写放大与日志噪音。
    const bucket = Math.floor(Date.now() / (5 * 60_000))
    const providerEventId = `oversize:${row.endpoint.id}:${bucket}`.slice(
      0,
      200,
    )

    await db
      .insert(webhookEvent)
      .values({
        id: idPart(),
        endpointId: row.endpoint.id,
        providerConfigId: row.config.id,
        providerEventId,
        type: 'inbound',
        payloadJson: JSON.stringify({
          rejected: 'payload_too_large',
          contentLength: input.contentLength,
        }),
        status: 'failed',
        error: 'payload_too_large',
      })
      .onConflictDoNothing()
  } catch (error) {
    logError('[webhook] failed to record oversize event:', error)
  }
}

export interface ProcessWebhookInput {
  providerKind: string
  endpointId: string
  rawBody: string
  headers: Record<string, string>
  /** 入站推送的后台任务托管（Serverless 的 waitUntil），见 ingestInbound */
  background?: BackgroundRunner
}

type EndpointRow = typeof webhookEndpoint.$inferSelect
type ConfigRow = typeof providerConfig.$inferSelect

type ClaimEventResult =
  { kind: 'claimed'; id: string } | { kind: 'duplicate' } | { kind: 'busy' }

/**
 * 抢占事件的处理权。
 * - claimed：本次抢到处理权（新插入、上次 failed 重投或卡死超时重新抢占）；
 * - duplicate：终态重复（processed / ignored / 重试耗尽已转 ignored），可安全返回 200；
 * - busy：事件仍被另一个请求处理中（未超 STALE_RECEIVED_MS 的 received）或并发抢占失败，
 *   必须返回非 2xx（503 + Retry-After）让发送方稍后重试。绝不能返回 200：Go spool 等发送方
 *   收到 2xx 会删除队列副本，若原请求随后处理失败，这封邮件就永久丢失。
 */
async function claimEvent(params: {
  event: VerifiedWebhookEvent
  endpoint: EndpointRow
  config: ConfigRow
}): Promise<ClaimEventResult> {
  const { event, endpoint, config } = params
  // 诊断快照必须脱敏：ignored 事件带的是服务商原始载荷，inbound 事件可能带
  // 未净化 HTML 与附件 base64，都不该原样落库（见 diagnostic-payload.ts）
  const payloadJson = JSON.stringify(webhookEventDiagnostic(event)).slice(
    0,
    50_000,
  )

  const inserted = await db
    .insert(webhookEvent)
    .values({
      id: idPart(),
      endpointId: endpoint.id,
      providerConfigId: config.id,
      providerEventId: event.eventId,
      type: event.type,
      payloadJson,
      status: 'received',
      receivedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: webhookEvent.id })

  if (inserted.length > 0) return { kind: 'claimed', id: inserted[0].id }

  const existingRows = await db
    .select({
      id: webhookEvent.id,
      status: webhookEvent.status,
      receivedAt: webhookEvent.receivedAt,
      attempts: webhookEvent.attempts,
    })
    .from(webhookEvent)
    .where(
      and(
        eq(webhookEvent.endpointId, endpoint.id),
        eq(webhookEvent.providerEventId, event.eventId),
      ),
    )
    .limit(1)
  const existing = existingRows[0] as
    | Pick<
        typeof webhookEvent.$inferSelect,
        'id' | 'status' | 'receivedAt' | 'attempts'
      >
    | undefined
  // 刚 onConflictDoNothing 却查不到行：多半是并发事务未提交或边界情况，按 busy 让对方重试
  if (!existing) return { kind: 'busy' }

  if (existing.status === 'failed' && existing.attempts >= MAX_EVENT_ATTEMPTS) {
    await db
      .update(webhookEvent)
      .set({
        status: 'ignored',
        error: 'retry_exhausted',
        outcome: JSON.stringify({
          status: 'ignored',
          reason: 'retry_exhausted',
        } satisfies WebhookOutcome),
        processedAt: new Date(),
      })
      .where(
        and(
          eq(webhookEvent.id, existing.id),
          eq(webhookEvent.status, 'failed'),
        ),
      )
    return { kind: 'duplicate' }
  }

  // 已终态的事件才是真重复：可以返回 2xx 确认
  if (existing.status === 'processed' || existing.status === 'ignored') {
    return { kind: 'duplicate' }
  }

  const staleCutoff = new Date(Date.now() - STALE_RECEIVED_MS)
  // 此处状态只剩 failed 或 received：failed 可重投；received 只有超过卡死阈值才可重抢
  const reclaimable =
    existing.status === 'failed' ||
    existing.receivedAt.getTime() < staleCutoff.getTime()
  // 仍停在未过期的 received：另一个请求正在处理，返回 busy（503）促使重试
  if (!reclaimable) return { kind: 'busy' }

  // 条件更新：两次重投并发到达时只有一个能抢到
  const reclaimed = await db
    .update(webhookEvent)
    .set({
      status: 'received',
      type: event.type,
      payloadJson,
      error: null,
      outcome: null,
      processedAt: null,
      // 刷新时间戳，作为本次处理的「心跳」，供下一次判断是否卡死
      receivedAt: new Date(),
      attempts: sql`${webhookEvent.attempts} + 1`,
    })
    .where(
      and(
        eq(webhookEvent.id, existing.id),
        or(
          eq(webhookEvent.status, 'failed'),
          and(
            eq(webhookEvent.status, 'received'),
            lt(webhookEvent.receivedAt, staleCutoff),
          ),
        ),
      ),
    )
    .returning({ id: webhookEvent.id })

  // 两个重投同时争抢同一行失败/超时事件时只有一个 UPDATE 命中；输家按 busy 让服务商稍后重试
  if (reclaimed.length === 0) return { kind: 'busy' }
  return { kind: 'claimed', id: reclaimed[0].id }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function outboundMessageExists(
  providerConfigId: string,
  providerMessageId: string,
): Promise<boolean> {
  return Boolean(
    (
      await db
        .select({ id: message.id })
        .from(message)
        .where(
          and(
            eq(message.providerConfigId, providerConfigId),
            eq(message.providerMessageId, providerMessageId),
            eq(message.direction, 'outbound'),
          ),
        )
        .limit(1)
    ).at(0),
  )
}

/** 状态事件可能比 sendMail 的本地落库更早到达,短暂等待后再判丢。 */
async function applyOutboundStatus(params: {
  providerConfigId: string
  providerMessageId: string
  status: MessageStatus
  rank: number
}): Promise<'updated' | 'exists' | 'missing'> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const rows = await db
      .update(message)
      .set({ status: params.status })
      .where(
        and(
          eq(message.providerConfigId, params.providerConfigId),
          eq(message.providerMessageId, params.providerMessageId),
          eq(message.direction, 'outbound'),
          sql`(case ${message.status}
            when 'delivered' then 2
            when 'bounced' then 3
            when 'complained' then 3
            when 'failed' then 3
            when 'suppressed' then 3
            else 1 end) <= ${params.rank}`,
        ),
      )
      .returning({ id: message.id, userId: message.userId })
    if (rows.length > 0) {
      publishUserEvent(rows[0].userId, {
        type: 'mail.changed',
        messageId: rows[0].id,
      })
      return 'updated'
    }
    if (
      await outboundMessageExists(
        params.providerConfigId,
        params.providerMessageId,
      )
    ) {
      return 'exists'
    }
    if (attempt < 4) await sleep(100)
  }
  return 'missing'
}

/**
 * 投诉阈值处置:只统计近 7 天同一域名下的 complained 状态。
 * 达到阈值后关闭该域名的发送开关并写审计,避免继续用被投诉的域名发信。
 */
async function handleComplaint(params: {
  providerConfigId: string
  providerMessageId: string
}) {
  const row = (
    await db
      .select({ mailboxId: message.mailboxId })
      .from(message)
      .where(
        and(
          eq(message.providerConfigId, params.providerConfigId),
          eq(message.providerMessageId, params.providerMessageId),
          eq(message.direction, 'outbound'),
        ),
      )
      .limit(1)
  ).at(0)
  if (!row) return

  const domainRow = (
    await db
      .select({ id: domain.id, hostname: domain.hostname })
      .from(mailbox)
      .innerJoin(domain, eq(domain.id, mailbox.domainId))
      .where(eq(mailbox.id, row.mailboxId))
      .limit(1)
  ).at(0)
  if (!domainRow) return

  const cutoff = new Date(Date.now() - COMPLAINT_WINDOW_MS)
  const countRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(message)
    .innerJoin(mailbox, eq(mailbox.id, message.mailboxId))
    .where(
      and(
        eq(mailbox.domainId, domainRow.id),
        eq(message.status, 'complained'),
        gt(message.receivedAt, cutoff),
      ),
    )
  const count = Number(countRows[0]?.count ?? 0)
  if (count < COMPLAINT_DISABLE_THRESHOLD) return

  const disabled = await db
    .update(domain)
    .set({ sendingEnabled: false, updatedAt: new Date() })
    .where(and(eq(domain.id, domainRow.id), eq(domain.sendingEnabled, true)))
    .returning({ id: domain.id })
  if (disabled.length === 0) return

  invalidatePublicLoginConfig()

  await db.insert(auditLog).values({
    id: idPart(),
    actorRole: 'system',
    action: 'domain.complaint_disable',
    targetType: 'domain',
    targetId: domainRow.hostname,
    metaJson: JSON.stringify({
      reason: 'complaints',
      count,
      windowDays: 7,
    }),
    createdAt: new Date(),
  })
}

/** 单个事件的处理：先抢占去重行，再落库；失败标记 failed 并抛出，让服务商重投 */
async function handleEvent(params: {
  event: VerifiedWebhookEvent
  endpoint: EndpointRow
  config: ConfigRow
  runtime: ProviderRuntimeConfig
  provider: ReturnType<typeof getProvider>
  background?: BackgroundRunner
}) {
  const { event, endpoint, config, runtime, provider } = params

  const claim = await claimEvent({ event, endpoint, config })
  if (claim.kind === 'duplicate') return { duplicate: true }
  if (claim.kind === 'busy') {
    throw new AppError(
      'webhook_in_progress',
      'Webhook 事件正在处理中，请稍后重试',
      503,
    )
  }

  // 显式再绑一次：闭包里用不到上一层的收窄结果
  const eventRowId = claim.id

  async function markProcessed(outcome?: WebhookOutcome) {
    await db.batch([
      db
        .update(webhookEvent)
        .set({
          status: 'processed',
          outcome: outcome ? JSON.stringify(outcome) : null,
          processedAt: new Date(),
        })
        .where(eq(webhookEvent.id, eventRowId)),
      db
        .update(webhookEndpoint)
        .set({
          lastEventAt: new Date(),
          eventCount: sql`${webhookEndpoint.eventCount} + 1`,
        })
        .where(eq(webhookEndpoint.id, endpoint.id)),
    ])
  }

  try {
    if (event.kind === 'inbound') {
      const outcome = await ingestInbound({
        providerConfigId: config.id,
        provider,
        runtime,
        data: event.data,
        background: params.background,
      })
      await markProcessed(
        outcome.status === 'stored'
          ? { status: 'stored', messageId: outcome.messageId }
          : outcome.status === 'unrouted'
            ? { status: 'unrouted', reason: outcome.reason }
            : { status: 'duplicate' },
      )
      return { outcome }
    }

    if (event.kind === 'status') {
      const rank = STATUS_RANK[event.data.status] ?? 1
      const outcome = await applyOutboundStatus({
        providerConfigId: config.id,
        providerMessageId: event.data.providerMessageId,
        status: event.data.status,
        rank,
      })
      if (outcome === 'missing') {
        // 多半是团队级 Webhook 里其它应用的事件,或者本地消息还没落库。
        // 已做过短暂重试,再返回 5xx 会让服务商持续重投;标记 ignored 并留痕。
        logError(
          '[webhook] status event has no local message:',
          new Error(event.data.providerMessageId),
        )
        await db
          .update(webhookEvent)
          .set({
            status: 'ignored',
            error: 'message_not_found',
            outcome: JSON.stringify({
              status: 'ignored',
              reason: 'message_not_found',
            } satisfies WebhookOutcome),
            processedAt: new Date(),
          })
          .where(eq(webhookEvent.id, eventRowId))
        return { status: 'ignored' }
      }
      if (event.data.status === 'complained') {
        try {
          await handleComplaint({
            providerConfigId: config.id,
            providerMessageId: event.data.providerMessageId,
          })
        } catch (error) {
          logError('[webhook] complaint handling failed:', error)
        }
      }
      await markProcessed({ status: outcome, mailStatus: event.data.status })
      return { status: outcome }
    }

    await db
      .update(webhookEvent)
      .set({
        status: 'ignored',
        outcome: JSON.stringify({
          status: 'ignored',
          reason: 'event_kind_ignored',
        } satisfies WebhookOutcome),
        processedAt: new Date(),
      })
      .where(eq(webhookEvent.id, eventRowId))
    return { ignored: true }
  } catch (error) {
    await db
      .update(webhookEvent)
      .set({
        status: 'failed',
        error: error instanceof Error ? error.message.slice(0, 500) : 'unknown',
        processedAt: new Date(),
      })
      .where(eq(webhookEvent.id, eventRowId))
    throw error
  }
}

export async function processWebhook(input: ProcessWebhookInput) {
  const row = (
    await db
      .select({
        endpoint: webhookEndpoint,
        config: providerConfig,
      })
      .from(webhookEndpoint)
      .innerJoin(
        providerConfig,
        eq(providerConfig.id, webhookEndpoint.providerConfigId),
      )
      .where(eq(webhookEndpoint.id, input.endpointId))
      .limit(1)
  )[0] as
    | {
        endpoint: typeof webhookEndpoint.$inferSelect
        config: typeof providerConfig.$inferSelect
      }
    | undefined

  if (!row || !row.endpoint.enabled) {
    throw new AppError('not_found', 'Webhook 端点不存在', 404)
  }

  const { endpoint, config } = row

  // URL 里的 kind 必须与端点所属服务商一致，避免把 A 家的推送配成 B 家的地址
  if (input.providerKind && input.providerKind !== config.kind) {
    throw new AppError(
      'validation_failed',
      'Webhook URL 与服务商类型不一致',
      400,
    )
  }

  // 没有可用签名密钥时一律拒绝：这是配置错误，不能返回 5xx 让服务商无限重试
  let webhookSecret = ''
  try {
    webhookSecret = decryptSecret(endpoint.signingSecretEnc)
  } catch {
    webhookSecret = ''
  }
  if (!webhookSecret) {
    throw new AppError(
      'unauthorized',
      'Webhook 端点签名密钥无效，请在管理后台重新保存',
      401,
    )
  }

  const provider = getProvider(config.kind)
  const runtime: ProviderRuntimeConfig = {
    apiKey: decryptSecret(config.apiKeyEnc),
    apiBaseUrl: config.apiBaseUrl,
    accountId: config.externalAccountId,
    webhookSecret,
  }

  // 验签失败直接 401，不写事件表
  const verified = await provider.verifyWebhook(
    input.rawBody,
    input.headers,
    runtime,
  )
  const events = Array.isArray(verified) ? verified : [verified]
  if (events.length === 0) return { ok: true, events: 0, results: [] }

  const results: unknown[] = []
  for (const event of events) {
    results.push(
      await handleEvent({
        event,
        endpoint,
        config,
        runtime,
        provider,
        background: input.background,
      }),
    )
  }

  return { ok: true, events: events.length, results }
}
