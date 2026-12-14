import { and, eq } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import { ftsInsert } from '#/server/mail/fts'
import { mailbox, message, messageBody, user } from '#/db/schema'
import { isUniqueConstraintError } from '#/server/errors'
import { getServerLocale, getServerT } from '#/i18n/server'
import type { Locale } from '#/i18n/config'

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

const FROM_ADDRESS = 'welcome@system'
const PROJECT_URL = 'https://github.com/uvexz/asms2'

export function buildWelcomeMessage(input: {
  siteName: string
  userName: string
  locale?: Locale
}) {
  const locale = input.locale ?? getServerLocale()
  const t = getServerT(locale)
  const siteName = input.siteName.trim() || 'asms2'
  const userName = input.userName.trim() || t('email:welcome.userFallback')
  const subject = t('email:welcome.subject', { site: siteName })

  const features = [
    {
      title: t('email:welcome.permanentTitle'),
      text: t('email:welcome.permanentText'),
    },
    {
      title: t('email:welcome.tempTitle'),
      text: t('email:welcome.tempText'),
    },
    {
      title: t('email:welcome.apiTitle'),
      text: t('email:welcome.apiText'),
    },
    {
      title: t('email:welcome.telegramTitle'),
      text: t('email:welcome.telegramText'),
    },
    {
      title: t('email:welcome.otherTitle'),
      text: t('email:welcome.otherText'),
    },
  ]

  const greeting = t('email:welcome.greeting', {
    name: userName,
    site: siteName,
  })
  const intro = t('email:welcome.intro', { site: siteName })
  const openSource = t('email:welcome.openSource', { url: PROJECT_URL })
  const autoFooter = t('email:welcome.autoFooter')

  const text = [
    greeting,
    intro,
    features.map((feature) => `- ${feature.title}:${feature.text}`).join('\n'),
    openSource,
    autoFooter,
  ].join('\n\n')

  // 站点名与用户名都来自用户输入,拼接后仍走一遍净化,和收件入库保持同一套规则
  const html = sanitizeEmailHtml(
    `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;color:#1f2937">
<p>${escapeHtml(greeting)}</p>
<p>${escapeHtml(intro)}</p>
<ul style="margin:8px 0;padding-left:20px">
${features
  .map(
    (feature) =>
      `<li style="margin-bottom:6px"><strong>${escapeHtml(feature.title)}</strong>:${escapeHtml(feature.text)}</li>`,
  )
  .join('\n')}
</ul>
<p>${escapeHtml(openSource)}</p>
<p style="color:#9ca3af;font-size:13px">${escapeHtml(autoFooter)}</p>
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
  locale?: Locale
}): Promise<boolean> {
  const locale = params.locale ?? getServerLocale()
  const fromName = getServerT(locale)('email:welcome.fromName')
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
    locale: params.locale,
  })

  const now = new Date()
  const messageId = idPart()
  const internetMessageId = `<welcome.${params.userId}@system>`
  const headers = {
    from: `${fromName} <${FROM_ADDRESS}>`,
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
        fromName: fromName,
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
        fromName: fromName,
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
