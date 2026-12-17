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
import { renderInboundPush } from './format'
import { sendPush } from './send'
import { recordPushOutcome } from './store'

/**
 * 入站邮件的 pushoo 推送。best-effort：任何失败只记通道的 lastError / 日志，
 * 绝不影响收件主流程（邮件已经入库，通知只是附加能力）。
 */
export async function notifyInboundPush(messageId: string): Promise<number> {
  const row = (
    await db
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
  ).at(0)
  // 封禁账号不推送；策略与 Telegram 保持一致
  if (!row || row.banned) return 0
  if (row.folder === 'spam' || row.folder === 'trash') {
    return 0
  }
  if (!(await isEmailVerificationSatisfied(row.emailVerified))) return 0

  const channels = await db
    .select()
    .from(pushChannel)
    .where(
      and(
        eq(pushChannel.userId, row.userId),
        eq(pushChannel.notifyEnabled, true),
      ),
    )
  const matched = channels.filter(
    (channel) =>
      channel.notifyScope === 'all' || channel.notifyScope === row.kind,
  )
  if (matched.length === 0) return 0

  const bodyText = (
    await db
      .select({
        text: sql<string>`substr(coalesce(${messageBody.textBody}, ''), 1, 2000)`,
      })
      .from(messageBody)
      .where(eq(messageBody.messageId, messageId))
      .limit(1)
  ).at(0)?.text

  const settings = await getSiteSettings()
  const siteUrl = (
    settings.siteUrl ??
    process.env.BETTER_AUTH_URL ??
    ''
  ).replace(/\/$/, '')
  const code = extractVerificationCode(row.subject, row.snippet, bodyText)

  // 通道之间并行发送，避免多个通道串行把 serverless 上的 4 秒兜底窗口吃满
  const results = await Promise.all(
    matched.map(async (channel) => {
      if (!isPushChannelId(channel.channel)) {
        await recordPushOutcome(channel.id, {
          ok: false,
          error: `不支持的推送方式：${channel.channel}`,
        })
        return false
      }

      let token: string
      try {
        token = decryptSecret(channel.tokenEnc)
      } catch {
        await recordPushOutcome(channel.id, {
          ok: false,
          error: 'Token 解密失败，请删除后重新添加',
        })
        return false
      }
      if (!token) {
        await recordPushOutcome(channel.id, {
          ok: false,
          error: 'Token 为空，请删除后重新添加',
        })
        return false
      }

      const locale = normalizeLocale(channel.locale)
      const rendered = renderInboundPush({
        kind: row.kind,
        mailboxAddress: row.address,
        fromName: row.fromName,
        fromAddress: row.fromAddress,
        subject: row.subject,
        snippet: row.snippet,
        receivedAt: (row.receivedAt ?? row.createdAt).getTime(),
        timezone: settings.timezone,
        code,
        locale,
        linkUrl: siteUrl ? `${siteUrl}/mail/${messageId}` : undefined,
      })

      const result = await sendPush(channel.channel, token, rendered)
      await recordPushOutcome(channel.id, result)
      if (!result.ok) {
        console.error(
          `[push] notify failed (${channel.channel}): ${result.error}`,
        )
        return false
      }
      return true
    }),
  )

  return results.filter(Boolean).length
}
