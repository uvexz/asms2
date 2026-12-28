import { and, eq, sql } from 'drizzle-orm'

import { db } from '#/db/client'
import { mailbox, message, messageBody, pushChannel, user } from '#/db/schema'
import { normalizeLocale } from '#/i18n/config'
import { decryptSecret } from '#/server/crypto/secret-box'
import { extractVerificationCode } from '#/server/mail/notification-text'
import {
  getSiteSettings,
  isEmailVerificationSatisfied,
} from '#/server/settings'
import { isPushChannelId } from '#/lib/push-channels'
import type { InboundNotificationContext } from '#/server/mail/notification-context'
import { renderInboundPush } from './format'
import { sendPush } from './send'

/**
 * 入站邮件的 pushoo 推送。best-effort：任何失败只记通道的 lastError / 日志，
 * 绝不影响收件主流程（邮件已经入库，通知只是附加能力）。
 */
export async function notifyInboundPush(
  messageId: string,
  context?: InboundNotificationContext,
): Promise<number> {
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

  // 封禁账号不推送；策略与 Telegram 保持一致
  if (!view || view.banned) return 0
  if (view.folder === 'spam' || view.folder === 'trash') {
    return 0
  }
  if (!(await isEmailVerificationSatisfied(view.emailVerified))) return 0

  const channels = await db
    .select()
    .from(pushChannel)
    .where(
      and(
        eq(pushChannel.userId, view.userId),
        eq(pushChannel.notifyEnabled, true),
      ),
    )
  const matched = channels.filter(
    (channel) =>
      channel.notifyScope === 'all' || channel.notifyScope === view.kind,
  )
  if (matched.length === 0) return 0

  const settings = await getSiteSettings()
  const siteUrl = (
    settings.siteUrl ??
    process.env.BETTER_AUTH_URL ??
    ''
  ).replace(/\/$/, '')
  const code = extractVerificationCode(
    view.subject,
    view.snippet,
    view.bodyText,
  )

  // 先并行完成外部推送，收集结果后用一次 db.batch 回写各通道状态，减少远程写往返
  const outcomes: {
    id: string
    result: { ok: true } | { ok: false; error: string }
  }[] = []

  const results = await Promise.all(
    matched.map(async (channel) => {
      if (!isPushChannelId(channel.channel)) {
        const result = {
          ok: false as const,
          error: `不支持的推送方式：${channel.channel}`,
        }
        outcomes.push({ id: channel.id, result })
        return false
      }

      let token: string
      try {
        token = decryptSecret(channel.tokenEnc)
      } catch {
        const result = {
          ok: false as const,
          error: 'Token 解密失败，请删除后重新添加',
        }
        outcomes.push({ id: channel.id, result })
        return false
      }
      if (!token) {
        const result = {
          ok: false as const,
          error: 'Token 为空，请删除后重新添加',
        }
        outcomes.push({ id: channel.id, result })
        return false
      }

      const locale = normalizeLocale(channel.locale)
      const rendered = renderInboundPush({
        kind: view.kind,
        mailboxAddress: view.address,
        fromName: view.fromName,
        fromAddress: view.fromAddress,
        subject: view.subject,
        snippet: view.snippet,
        receivedAt: view.receivedAtMs,
        timezone: settings.timezone,
        code,
        locale,
        linkUrl: siteUrl ? `${siteUrl}/mail/${messageId}` : undefined,
      })

      const result = await sendPush(channel.channel, token, rendered)
      outcomes.push({ id: channel.id, result })
      if (!result.ok) {
        console.error(
          `[push] notify failed (${channel.channel}): ${result.error}`,
        )
        return false
      }
      return true
    }),
  )

  if (outcomes.length > 0) {
    try {
      await db.batch(
        outcomes.map(({ id, result }) =>
          result.ok
            ? db
                .update(pushChannel)
                .set({
                  lastNotifiedAt: new Date(),
                  lastError: null,
                  lastErrorAt: null,
                })
                .where(eq(pushChannel.id, id))
            : db
                .update(pushChannel)
                .set({
                  lastError: result.error.slice(0, 300),
                  lastErrorAt: new Date(),
                })
                .where(eq(pushChannel.id, id)),
        ) as never,
      )
    } catch (error) {
      console.error('[push] batch record outcome failed:', error)
    }
  }

  return results.filter(Boolean).length
}
