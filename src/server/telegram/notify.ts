import { normalizeLocale } from '#/i18n/config'
import { getServerT } from '#/i18n/server'
import { and, eq, sql } from 'drizzle-orm'

import { db } from '#/db/client'
import {
  mailbox,
  message,
  messageBody,
  telegramLink,
  telegramPush,
  user,
} from '#/db/schema'
import { resolveUserCapabilities } from '#/server/levels'
import {
  getSiteSettings,
  isEmailVerificationSatisfied,
} from '#/server/settings'
import { sendMessage, TelegramError } from './api'
import type { InlineKeyboard, TgMessage } from './api'
import { getTelegramRuntime, recordTelegramError } from './config'
import { extractVerificationCode, renderInboundNotification } from './format'
import { touchNotifiedAt } from './link'
import type { InboundNotificationContext } from '#/server/mail/notification-context'

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 入站邮件推送。best-effort：任何失败都只记日志/配置里的 lastError，
 * 绝不影响收件主流程（邮件已经入库，通知只是附加能力）。
 */
export async function notifyInboundMessage(
  messageId: string,
  context?: InboundNotificationContext,
): Promise<number> {
  const runtime = await getTelegramRuntime()
  if (!runtime) return 0

  // 有 ingest 快照时直接用内存数据；独立调用时才回查数据库
  const view = context
    ? {
        userId: context.userId,
        folder: context.folder,
        fromName: context.fromName,
        fromAddress: context.fromAddress,
        subject: context.subject,
        snippet: context.snippet,
        receivedAtMs: context.receivedAtMs,
        address: context.address,
        kind: context.kind,
        banned: context.banned,
        emailVerified: context.emailVerified,
        levelId: context.levelId,
        mailboxLimit: context.mailboxLimit,
        sendLimit: context.sendLimit,
        bodyText: context.bodyPrefix,
      }
    : await (async () => {
        const [row, bodyRow] = await Promise.all([
          db
            .select({
              userId: message.userId,
              folder: message.folder,
              fromName: message.fromName,
              fromAddress: message.fromAddress,
              subject: message.subject,
              snippet: message.snippet,
              receivedAt: message.receivedAt,
              createdAt: message.createdAt,
              address: mailbox.address,
              kind: mailbox.kind,
              banned: user.banned,
              emailVerified: user.emailVerified,
              levelId: user.levelId,
              mailboxLimit: user.mailboxLimit,
              sendLimit: user.sendLimit,
            })
            .from(message)
            .innerJoin(mailbox, eq(mailbox.id, message.mailboxId))
            .innerJoin(user, eq(user.id, message.userId))
            .where(eq(message.id, messageId))
            .limit(1)
            .then((rows) => rows.at(0)),
          db
            .select({
              text: sql<string>`substr(coalesce(${messageBody.textBody}, ''), 1, 2000)`,
            })
            .from(messageBody)
            .where(eq(messageBody.messageId, messageId))
            .limit(1)
            .then((rows) => rows.at(0)),
        ])
        if (!row) return null
        return {
          ...row,
          receivedAtMs: (row.receivedAt ?? row.createdAt).getTime(),
          bodyText: bodyRow?.text ?? null,
        }
      })()

  // 封禁账号的 Telegram 绑定不会被删除，这里停止推送
  if (!view || view.banned) return 0
  // 被反垃圾命中（或用户规则）投进垃圾箱/回收站的邮件不推送，
  // 否则「已判定为垃圾」的邮件仍会打扰用户。
  if (view.folder === 'spam' || view.folder === 'trash') {
    console.warn(
      `[telegram] notify skipped for ${messageId}: message in ${view.folder}`,
    )
    return 0
  }
  if (!(await isEmailVerificationSatisfied(view.emailVerified))) return 0

  const links = await db
    .select()
    .from(telegramLink)
    .where(
      and(
        eq(telegramLink.userId, view.userId),
        eq(telegramLink.notifyEnabled, true),
      ),
    )

  const matched = links.filter(
    (link) => link.notifyScope === 'all' || link.notifyScope === view.kind,
  )
  if (matched.length === 0) {
    // 绑定了会话但关掉通知 / 推送范围不匹配时，最容易误判成「推送坏了」。
    // 只在该用户确实有绑定时留一条日志，避免没绑定的账号刷屏。
    if (links.length > 0) {
      console.warn(
        `[telegram] notify skipped for ${messageId}: ${links.length} link(s), none enabled for ${view.kind}`,
      )
    }
    return 0
  }

  const settings = await getSiteSettings()
  const caps = await resolveUserCapabilities({
    levelId: view.levelId,
    mailboxLimit: view.mailboxLimit,
    sendLimit: view.sendLimit,
  })
  // 只有真的能发件时才提示「回复即可回信」：等级必须允许发信，
  // 别名邮箱还受管理员站点开关 allowTempSend 限制；Agent 邮箱仅允许 API 发信。
  const canReply =
    caps.allowSend &&
    (view.kind === 'permanent' ||
      (view.kind === 'temp' && settings.allowTempSend))
  const siteUrl = (
    settings.siteUrl ??
    process.env.BETTER_AUTH_URL ??
    ''
  ).replace(/\/$/, '')

  let sent = 0
  let firstError: string | null = null

  for (const link of matched) {
    const locale = normalizeLocale(link.locale)
    const t = getServerT(locale)
    const text =
      renderInboundNotification({
        kind: view.kind,
        mailboxAddress: view.address,
        fromName: view.fromName,
        fromAddress: view.fromAddress,
        subject: view.subject,
        snippet: view.snippet,
        receivedAt: view.receivedAtMs,
        timezone: settings.timezone,
        code: extractVerificationCode(
          view.subject,
          view.snippet,
          view.bodyText,
        ),
        locale,
      }) + (canReply ? `\n\n<i>↩️ ${t('telegram:status.replyHint')}</i>` : '')

    const keyboard: InlineKeyboard = [
      [
        {
          text: t('telegram:commands.viewMessage'),
          callback_data: `d:${messageId}`,
        },
        {
          text: t('telegram:commands.markRead'),
          callback_data: `r:${messageId}`,
        },
      ],
    ]
    if (siteUrl) {
      keyboard.push([
        {
          text: t('telegram:commands.openInWeb'),
          url: `${siteUrl}/mail/${messageId}`,
        },
      ])
    }

    const result = await deliver(runtime.token, link.chatId, text, keyboard)
    if ('sent' in result) {
      await recordPush(link.chatId, result.sent, messageId, view.userId)
      await touchNotifiedAt(link.id)
      sent += 1
      continue
    }

    const failure = result.error
    firstError ??= failure

    // 用户拉黑/删除机器人后 Telegram 返回 403，直接关掉该会话的推送
    if (/blocked|chat not found|user is deactivated/i.test(failure)) {
      await db
        .update(telegramLink)
        .set({ notifyEnabled: false, updatedAt: new Date() })
        .where(eq(telegramLink.id, link.id))
        .catch(() => undefined)
    }
  }

  if (firstError) {
    console.error('[telegram] notify failed:', firstError)
    await recordTelegramError(`推送失败：${firstError}`)
  }

  return sent
}

/** 记录推送映射，供 TG 内「回复」定位原邮件；失败只记日志 */
async function recordPush(
  chatId: string,
  sent: TgMessage,
  messageId: string,
  userId: string,
) {
  if (!sent.message_id) return
  await db
    .insert(telegramPush)
    .values({ chatId, tgMessageId: sent.message_id, messageId, userId })
    .onConflictDoNothing()
    .catch((error: unknown) => {
      console.error('[telegram] record push failed:', error)
    })
}

/** 发送一条推送；返回发出的消息或错误描述（429 且等待短时重试一次） */
async function deliver(
  token: string,
  chatId: string,
  text: string,
  keyboard: InlineKeyboard,
): Promise<{ sent: TgMessage } | { error: string }> {
  try {
    return { sent: await sendMessage(token, { chatId, text, keyboard }) }
  } catch (error) {
    let failure: unknown = error

    if (
      failure instanceof TelegramError &&
      failure.code === 'rate_limited' &&
      (failure.retryAfter ?? 0) <= 3
    ) {
      await sleep((failure.retryAfter ?? 1) * 1000)
      try {
        return { sent: await sendMessage(token, { chatId, text, keyboard }) }
      } catch (retryError) {
        failure = retryError
      }
    }

    return {
      error: failure instanceof Error ? failure.message : 'Telegram 推送失败',
    }
  }
}
