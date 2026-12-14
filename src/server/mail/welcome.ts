import { and, eq } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import { ftsInsert } from '#/server/mail/fts'
import { mailbox, message, messageBody, user } from '#/db/schema'
import { isUniqueConstraintError } from '#/server/errors'

import {
  escapeHtml,
  makeSnippet,
  sanitizeEmailHtml,
  serializeHeaders,
} from './content'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

/**
 * 系统欢迎邮件没有服务商来源。`message.provider_config_id` 没有外键,
 * 这里用固定值标记来源,并配合固定的 providerMessageId 让唯一索引保证只投一次。
 */
const SYSTEM_PROVIDER_CONFIG_ID = 'system'
const WELCOME_PROVIDER_MESSAGE_ID = 'welcome'
const FROM_NAME = '系统自动推送'
const FROM_ADDRESS = 'welcome@system'
const PROJECT_URL = 'https://github.com/uvexz/asms2'

export function buildWelcomeMessage(input: {
  siteName: string
  userName: string
}) {
  const siteName = input.siteName.trim() || 'asms2'
  const userName = input.userName.trim() || '朋友'
  const subject = `欢迎使用 ${siteName}`

  const features = [
    {
      title: '主邮箱',
      text: '固定地址用来日常收信、发信,一个账号可以建多个,数量由配额决定。',
    },
    {
      title: '别名邮箱',
      text: '创建后有一段考察期,期间收到任意一封邮件就永久保留;超时没收到则自动失效,不占主邮箱名额。',
    },
    {
      title: 'API 与 Bitwarden',
      text: '用 API Key 调用发信、读信、建邮箱;兼容 addy.io 协议,在 Bitwarden 的「生成器 → 用户名 → 转发邮箱别名」里填本站地址和 API Key,就能直接创建别名邮箱。',
    },
    {
      title: 'Telegram 通知',
      text: '在个人设置里绑定 Bot 后,新邮件实时推送,验证码会自动识别并直接显示;也能用 /new 建别名邮箱、查看正文、标记已读。',
    },
    {
      title: '其他',
      text: '多域名、发信附件、每日发件配额、回收站和管理员面板。',
    },
  ]

  const text = [
    `尊敬的${userName},欢迎使用 ${siteName}。`,
    `${siteName} 是一个轻量的邮箱服务,主要功能包括:`,
    features.map((feature) => `- ${feature.title}:${feature.text}`).join('\n'),
    `本项目 asms2 完全开源,代码在 ${PROJECT_URL},支持自部署,欢迎自行搭建一套。`,
    '本邮件为自动推送,请勿回复。',
  ].join('\n\n')

  // 站点名与用户名都来自用户输入,拼接后仍走一遍净化,和收件入库保持同一套规则
  const html = sanitizeEmailHtml(
    `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;color:#1f2937">
<p>尊敬的${escapeHtml(userName)},欢迎使用 ${escapeHtml(siteName)}。</p>
<p>${escapeHtml(siteName)} 是一个轻量的邮箱服务,主要功能包括:</p>
<ul style="margin:8px 0;padding-left:20px">
${features
  .map(
    (feature) =>
      `<li style="margin-bottom:6px"><strong>${feature.title}</strong>:${escapeHtml(feature.text)}</li>`,
  )
  .join('\n')}
</ul>
<p>本项目 asms2 完全开源,代码在 <a href="${PROJECT_URL}">${PROJECT_URL}</a>,支持自部署,欢迎自行搭建一套。</p>
<p style="color:#9ca3af;font-size:13px">本邮件为自动推送,请勿回复。</p>
</div>`,
  )

  return { subject, text, html }
}

/**
 * 是否还从未拥有过主邮箱。软删的历史记录也算,
 * 避免用户删掉第一个邮箱后再建一个时又收到一次欢迎邮件。
 */
export async function isFirstPermanentMailbox(
  userId: string,
): Promise<boolean> {
  const row = (
    await db
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(and(eq(mailbox.userId, userId), eq(mailbox.kind, 'permanent')))
      .limit(1)
  ).at(0)
  return !row
}

/**
 * 把欢迎邮件直接写入收件箱。这里不经过服务商:发件地址 `welcome@system`
 * 不是真实域名,也无法保证站点已配置可发信的域名。
 *
 * 返回是否真正写入;并发/重复调用命中唯一索引时返回 false。
 */
export async function deliverWelcomeMessage(params: {
  userId: string
  mailboxId: string
  mailboxAddress: string
  siteName: string
}): Promise<boolean> {
  const displayName =
    (
      await db
        .select({ name: user.name })
        .from(user)
        .where(eq(user.id, params.userId))
        .limit(1)
    ).at(0)?.name || params.mailboxAddress.split('@')[0]

  const { subject, text, html } = buildWelcomeMessage({
    siteName: params.siteName,
    userName: displayName,
  })

  const now = new Date()
  const messageId = idPart()
  const internetMessageId = `<welcome.${params.userId}@system>`
  const headers = {
    from: `${FROM_NAME} <${FROM_ADDRESS}>`,
    to: params.mailboxAddress,
    subject,
    date: now.toUTCString(),
    'message-id': internetMessageId,
  }

  try {
    await db.batch([
      db.insert(message).values({
        id: messageId,
        userId: params.userId,
        mailboxId: params.mailboxId,
        direction: 'inbound',
        folder: 'inbox',
        providerConfigId: SYSTEM_PROVIDER_CONFIG_ID,
        // 每个用户固定一个 providerMessageId,唯一索引负责幂等
        providerMessageId: `${WELCOME_PROVIDER_MESSAGE_ID}:${params.userId}`,
        internetMessageId,
        threadKey: `welcome@system|${subject}`.slice(0, 190),
        fromName: FROM_NAME,
        fromAddress: FROM_ADDRESS,
        toJson: JSON.stringify([params.mailboxAddress]),
        subject,
        snippet: makeSnippet(text),
        status: 'received',
        isRead: false,
        isStarred: false,
        hasAttachments: false,
        attachmentCount: 0,
        size: new TextEncoder().encode(html).length,
        receivedAt: now,
        createdAt: now,
      }),
      db.insert(messageBody).values({
        messageId,
        htmlSanitized: html,
        textBody: text,
        headersJson: serializeHeaders(headers),
      }),
      ftsInsert({
        messageId,
        userId: params.userId,
        subject,
        fromName: FROM_NAME,
        fromAddress: FROM_ADDRESS,
        text,
      }),
    ])
    return true
  } catch (error) {
    if (isUniqueConstraintError(error)) return false
    throw error
  }
}
