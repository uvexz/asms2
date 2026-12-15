import { createHash } from 'node:crypto'

import { and, eq, lt, or, sql } from 'drizzle-orm'

import { db } from '#/db/client'
import {
  mailbox,
  message as messageTable,
  telegramPush,
  telegramUpdate,
  user as userTable,
} from '#/db/schema'
import type { SessionUser } from '#/server/auth/guards'
import { resolveUserCapabilitiesById } from '#/server/levels'
import { sendMail } from '#/server/mail/send'
import { AppError } from '#/server/errors'
import { normalizeLocale } from '#/i18n/config'
import type { Locale } from '#/i18n/config'
import { getServerLocale, getServerT } from '#/i18n/server'
import type { ServerT } from '#/i18n/server'
import { PREFIX_MAX_LENGTH } from '#/lib/limits'
import { randomNameLocalPart } from '#/lib/name-prefix'
import { escapeHtml, sanitizedHtmlToText } from '#/server/mail/content'
import {
  createMailbox,
  getMailboxOrThrow,
  listMailboxes,
  removeMailbox,
} from '#/server/mail/mailbox'
import { getMessage, listMessages, markRead } from '#/server/mail/message'
import {
  getSiteSettings,
  isEmailVerificationSatisfied,
} from '#/server/settings'
import {
  answerCallbackQuery,
  editMessageText,
  sendMessage,
  TelegramError,
} from './api'
import type {
  InlineKeyboard,
  TgCallbackQuery,
  TgMessage,
  TgUpdate,
  TgUser,
} from './api'
import { getTelegramRuntime, recordTelegramError } from './config'
import type { TelegramRuntime } from './config'
import {
  formatRemaining,
  renderInboxPreview,
  renderMailboxList,
  renderMessageDetail,
  truncateText,
} from './format'
import {
  bindChat,
  consumeBindCode,
  getLinkByChat,
  MAX_LINKS_PER_USER,
  unbindChat,
} from './link'
import type { TelegramLinkWithUser } from './link'

const MAX_LISTED_MAILBOXES = 8
const STALE_PROCESSING_MS = 60_000
const MAX_UPDATE_ATTEMPTS = 8
const UPDATE_ERROR_MAX_LENGTH = 500

/** 不需要账号可用即可执行的命令：查看帮助、查看 chat_id、解绑 */
const ALWAYS_ALLOWED_COMMANDS = new Set(['help', 'id', 'unbind'])

/** 推送推送/命令的语言：优先 Telegram 用户语言，其次绑定记录，最后请求上下文 */
function resolveLocale(
  tgUser?: TgUser | null,
  link?: { locale?: string | null } | null,
): Locale {
  if (tgUser?.language_code) return normalizeLocale(tgUser.language_code)
  if (link?.locale) return normalizeLocale(link.locale)
  return getServerLocale()
}

function errorText(t: ServerT, error: AppError): string {
  if (error.key) {
    return t(error.key, error.params)
  }
  return t(`errors:${error.code}`)
}

function helpText(t: ServerT): string {
  return [
    `<b>${t('telegram:commands.helpTitle')}</b>`,
    t('telegram:commands.helpStart'),
    t('telegram:commands.helpBind'),
    t('telegram:commands.helpUnbind'),
    t('telegram:commands.helpNew'),
    t('telegram:commands.helpList'),
    t('telegram:commands.helpId'),
    t('telegram:commands.helpHelp'),
    '',
    t('telegram:commands.helpFooter'),
  ].join('\n')
}

function mainKeyboard(t: ServerT): InlineKeyboard {
  return [
    [
      { text: t('telegram:commands.newAlias'), callback_data: 'new:temp' },
      { text: t('telegram:commands.myMailboxes'), callback_data: 'l:0' },
    ],
  ]
}

/**
 * 账号被封禁、或站点要求验证邮箱而账号未验证时，机器人只允许解绑。
 * 网页端会话在封禁时会被撤销，Telegram 绑定不会，所以这里必须再拦一次。
 */
async function blockedReason(
  link: TelegramLinkWithUser | null,
  t: ServerT,
): Promise<string | null> {
  if (!link) return null
  if (link.userBanned) return t('telegram:status.blockedBanned')
  if (!(await isEmailVerificationSatisfied(link.userEmailVerified))) {
    return t('telegram:status.blockedVerify')
  }
  return null
}

/**
 * Webhook 入口：原子抢占 → 分发 → 标记完成。
 * 已处理及未超时的处理中记录按重复请求跳过；失败或卡死记录允许重试。
 * 处理异常必须抛出，让 webhook 返回 5xx，而不是由 Telegram 误判为已消费。
 */
export async function handleTelegramUpdate(update: TgUpdate): Promise<void> {
  const runtime = await getTelegramRuntime()
  if (!runtime) return

  const message = update.message ?? update.edited_message
  const chatId = String(
    message?.chat.id ?? update.callback_query?.message?.chat.id ?? '',
  )
  const now = new Date()
  const stale = new Date(now.getTime() - STALE_PROCESSING_MS)

  const claimed = await db
    .insert(telegramUpdate)
    .values({
      updateId: update.update_id,
      chatId: chatId || null,
      kind: update.callback_query ? 'callback' : 'message',
      status: 'processing',
      attempts: 1,
      updatedAt: now,
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: telegramUpdate.updateId,
      set: {
        status: 'processing',
        updatedAt: now,
        attempts: sql`${telegramUpdate.attempts} + 1`,
      },
      where: and(
        lt(telegramUpdate.attempts, MAX_UPDATE_ATTEMPTS),
        or(
          eq(telegramUpdate.status, 'failed'),
          and(
            eq(telegramUpdate.status, 'processing'),
            lt(telegramUpdate.updatedAt, stale),
          ),
        ),
      ),
    })
    .returning({ updateId: telegramUpdate.updateId })

  // 迁移前的记录默认 processed，因此也会在这里去重；达到重试上限同样跳过。
  if (claimed.length === 0) return

  try {
    if (update.callback_query) {
      await handleCallback(runtime, update.callback_query)
    } else if (update.message) {
      // 编辑消息、贴纸、图片等一律不处理，避免噪音
      await handleMessage(runtime, update.message)
    }

    // 即使 update 类型被忽略，也视为成功消费，不能无限重推。
    // 若副作用已完成而这里写库失败，重试会重新执行副作用；当前不保证端到端幂等。
    await db
      .update(telegramUpdate)
      .set({ status: 'processed', updatedAt: new Date(), lastError: null })
      .where(eq(telegramUpdate.updateId, update.update_id))
  } catch (error) {
    const reason = error instanceof Error ? error.message : '处理失败'
    console.error('[telegram] update failed:', reason)

    // 状态落库失败也必须抛出原始异常，不能吞掉后让 webhook 返回 200。
    await db
      .update(telegramUpdate)
      .set({
        status: 'failed',
        updatedAt: new Date(),
        lastError: reason.slice(0, UPDATE_ERROR_MAX_LENGTH),
      })
      .where(eq(telegramUpdate.updateId, update.update_id))
    await recordTelegramError(reason)

    throw error
  }
}

/* ---------------------------------------------------------------- message */

async function handleMessage(runtime: TelegramRuntime, message: TgMessage) {
  const from = message.from
  if (!from || from.is_bot) return
  const chatId = String(message.chat.id)
  const locale = resolveLocale(from)
  const t = getServerT(locale)

  if (message.chat.type !== 'private') {
    await reply(runtime, chatId, t('telegram:status.privateOnly'))
    return
  }

  if (message.reply_to_message) {
    const handled = await handleReply(
      runtime,
      chatId,
      message,
      message.reply_to_message,
      locale,
    )
    if (handled) return
  }

  const text = message.text?.trim()
  if (!text) {
    await reply(runtime, chatId, t('telegram:status.textOnly'))
    return
  }
  if (!text.startsWith('/')) {
    await reply(runtime, chatId, t('telegram:status.helpHint'))
    return
  }

  const [rawCommand, ...args] = text.split(/\s+/)
  const command = rawCommand.slice(1).split('@')[0].toLowerCase()
  const link = await getLinkByChat(chatId)
  const blocked = await blockedReason(link, t)
  if (blocked && !ALWAYS_ALLOWED_COMMANDS.has(command)) {
    await reply(runtime, chatId, blocked)
    return
  }

  switch (command) {
    case 'start':
      if (args[0]) {
        await handleBind(runtime, chatId, args[0], link, from, locale)
      } else {
        await handleStart(runtime, chatId, Boolean(link), locale)
      }
      return

    case 'help':
      await reply(runtime, chatId, helpText(t), mainKeyboard(t))
      return

    case 'bind':
      if (!args[0]) {
        await reply(runtime, chatId, t('telegram:commands.bindUsage'))
        return
      }
      await handleBind(runtime, chatId, args[0], link, from, locale)
      return

    case 'unbind':
      if (!link) {
        await reply(runtime, chatId, t('telegram:status.needBind'))
        return
      }
      await reply(runtime, chatId, t('telegram:commands.unbindConfirm'), [
        [
          {
            text: t('telegram:commands.unbindYes'),
            callback_data: 'unbind:yes',
          },
        ],
      ])
      return

    case 'new':
      await handleNew(runtime, chatId, link, args[0], locale)
      return

    case 'list':
      await handleList(runtime, chatId, link, locale)
      return

    case 'id':
      await reply(
        runtime,
        chatId,
        t('telegram:commands.currentChatId', { chatId }),
      )
      return

    default:
      await reply(
        runtime,
        chatId,
        t('telegram:commands.unknown', {
          command,
          help: helpText(t),
        }),
      )
  }
}

/* ------------------------------------------------------------------ reply */

const MAX_REPLY_LENGTH = 10_000

/** 回复时主题加 Re: 前缀，已有 Re:/回复: 的不再重复 */
export function replySubject(subject: string | null, t: ServerT): string {
  const s = subject?.trim() || t('telegram:labels.noSubject')
  return /^(re|回复)\s*[:：]/i.test(s) ? s : `Re: ${s}`
}

/** 原邮件的回信地址：优先 Reply-To，其次发件人 */
function replyTarget(replyToJson: string | null, fromAddress: string): string {
  if (replyToJson) {
    try {
      const list: unknown = JSON.parse(replyToJson)
      const first = Array.isArray(list) ? list[0] : null
      if (typeof first === 'string' && first.trim()) return first.trim()
      if (
        first &&
        typeof first === 'object' &&
        typeof (first as { address?: unknown }).address === 'string'
      ) {
        return (first as { address: string }).address
      }
    } catch {
      // 忽略损坏的 Reply-To，回落到发件人
    }
  }
  return fromAddress
}

/** 同一条 TG 消息永远得到同一个幂等键：webhook 重推 / 重复 update 只发一次 */
export function telegramReplyKey(chatId: string, tgMessageId: number): string {
  const digest = createHash('sha256')
    .update(`tg/${chatId}/${tgMessageId}`)
    .digest('hex')
  return `tg-${digest.slice(0, 40)}`
}

/**
 * 处理对推送消息的回复。返回 false 表示交给命令流程（回复里发的是 /命令）。
 * 只回复已收到的邮件，不支持在 TG 里新写邮件。
 */
async function handleReply(
  runtime: TelegramRuntime,
  chatId: string,
  message: TgMessage,
  replyTo: TgMessage,
  locale: Locale,
): Promise<boolean> {
  const t = getServerT(locale)
  const raw = message.text ?? ''
  if (raw.trim().startsWith('/')) return false

  const link = await getLinkByChat(chatId)
  if (!link) {
    await reply(runtime, chatId, t('telegram:status.needBind'))
    return true
  }
  const blocked = await blockedReason(link, t)
  if (blocked) {
    await reply(runtime, chatId, blocked)
    return true
  }

  const push = (
    await db
      .select()
      .from(telegramPush)
      .where(
        and(
          eq(telegramPush.chatId, chatId),
          eq(telegramPush.tgMessageId, replyTo.message_id),
        ),
      )
      .limit(1)
  ).at(0)
  if (!push) {
    await reply(runtime, chatId, t('telegram:status.notPush'))
    return true
  }

  const body = raw.trim()
  if (!body) {
    await reply(runtime, chatId, t('telegram:status.replyTextOnly'))
    return true
  }
  if (raw.length > MAX_REPLY_LENGTH) {
    await reply(
      runtime,
      chatId,
      t('telegram:status.replyTooLong', { max: MAX_REPLY_LENGTH }),
    )
    return true
  }

  const original = (
    await db
      .select({
        id: messageTable.id,
        userId: messageTable.userId,
        mailboxId: messageTable.mailboxId,
        direction: messageTable.direction,
        fromAddress: messageTable.fromAddress,
        replyToJson: messageTable.replyToJson,
        subject: messageTable.subject,
        mailboxStatus: mailbox.status,
      })
      .from(messageTable)
      .innerJoin(mailbox, eq(mailbox.id, messageTable.mailboxId))
      .where(eq(messageTable.id, push.messageId))
      .limit(1)
  ).at(0)
  if (
    !original ||
    original.userId !== link.userId ||
    push.userId !== link.userId ||
    original.direction !== 'inbound'
  ) {
    await reply(runtime, chatId, t('telegram:status.notFoundReply'))
    return true
  }
  if (original.mailboxStatus !== 'active') {
    await reply(runtime, chatId, t('telegram:status.mailboxUnavailable'))
    return true
  }

  const row = (
    await db
      .select()
      .from(userTable)
      .where(eq(userTable.id, link.userId))
      .limit(1)
  ).at(0)
  if (!row) {
    await reply(runtime, chatId, t('telegram:status.needBind'))
    return true
  }
  const sessionUser: SessionUser = {
    id: row.id,
    email: row.email,
    name: row.name,
    image: row.image,
    role: row.role,
    banned: row.banned,
    emailVerified: row.emailVerified,
    mailboxLimit: row.mailboxLimit,
    sendLimit: row.sendLimit,
  }

  const to = replyTarget(original.replyToJson, original.fromAddress)
  try {
    const result = await sendMail(sessionUser, {
      fromMailboxId: original.mailboxId,
      to,
      subject: replySubject(original.subject, t),
      text: raw,
      inReplyTo: original.id,
      idempotencyKey: telegramReplyKey(chatId, message.message_id),
    })
    await reply(
      runtime,
      chatId,
      [
        result.replayed
          ? t('telegram:status.alreadySent')
          : t('telegram:status.sent'),
        `${t('telegram:labels.to')}${t('telegram:labels.separator')}<code>${escapeHtml(result.to.join(', '))}</code>`,
        `${t('telegram:labels.subject')}${t('telegram:labels.separator')}${escapeHtml(result.subject)}`,
      ].join('\n'),
    )
  } catch (error) {
    if (error instanceof AppError) {
      await reply(
        runtime,
        chatId,
        t('telegram:status.replyFailed', { reason: escapeHtml(error.message) }),
      )
      return true
    }
    throw error
  }
  return true
}

async function handleStart(
  runtime: TelegramRuntime,
  chatId: string,
  bound: boolean,
  locale: Locale,
) {
  const t = getServerT(locale)
  if (bound) {
    await reply(
      runtime,
      chatId,
      t('telegram:commands.startBound', { help: helpText(t) }),
      mainKeyboard(t),
    )
    return
  }

  await reply(runtime, chatId, t('telegram:commands.startWelcome'))
}

async function handleBind(
  runtime: TelegramRuntime,
  chatId: string,
  code: string,
  existing: Awaited<ReturnType<typeof getLinkByChat>>,
  tgUser: TgUser,
  locale: Locale,
) {
  const t = getServerT(locale)
  if (existing) {
    await reply(runtime, chatId, t('telegram:commands.bindAlready'))
    return
  }

  const userId = await consumeBindCode(code)
  if (!userId) {
    await reply(runtime, chatId, t('telegram:commands.bindInvalid'))
    return
  }

  const result = await bindChat({ chatId, userId, tgUser })
  if (!result.ok) {
    const reason =
      result.reason === 'chat_taken'
        ? t('telegram:commands.bindChatTaken')
        : result.reason === 'link_limit'
          ? t('telegram:commands.bindLinkLimit', { max: MAX_LINKS_PER_USER })
          : result.reason === 'user_banned'
            ? t('telegram:commands.bindUserBanned')
            : t('telegram:commands.bindUserMissing')
    await reply(runtime, chatId, reason)
    return
  }

  await reply(
    runtime,
    chatId,
    [
      t('telegram:commands.bindSuccess', { email: escapeHtml(result.email) }),
      '',
      helpText(t),
    ].join('\n'),
    mainKeyboard(t),
  )
}

async function handleNew(
  runtime: TelegramRuntime,
  chatId: string,
  link: Awaited<ReturnType<typeof getLinkByChat>>,
  prefix: string | undefined,
  locale: Locale,
) {
  const t = getServerT(locale)
  if (!link) {
    await reply(runtime, chatId, t('telegram:status.needBind'))
    return
  }

  // 最短长度按用户等级取；最长固定 32 位
  const caps = await resolveUserCapabilitiesById(link.userId)
  const tempPrefixMin = Math.min(caps.tempPrefixMin, PREFIX_MAX_LENGTH)
  const localPart =
    prefix?.trim().toLowerCase() ||
    randomNameLocalPart({
      minLength: tempPrefixMin,
      maxLength: PREFIX_MAX_LENGTH,
    })

  try {
    const box = await createMailbox(link.userId, {
      kind: 'temp',
      localPart,
    })
    const remaining = formatRemaining(box.expiresAt, locale)
    await reply(
      runtime,
      chatId,
      [
        t('telegram:commands.newCreated'),
        `<code>${escapeHtml(box.address)}</code>`,
        remaining
          ? t('telegram:commands.newRemainingPeriod', { remaining })
          : t('telegram:commands.newRetained'),
      ].join('\n'),
      [
        [
          {
            text: t('telegram:commands.newViewInbox'),
            callback_data: `b:${box.id}`,
          },
        ],
        [
          {
            text: t('telegram:commands.newCreateAnother'),
            callback_data: 'new:temp',
          },
        ],
      ],
    )
  } catch (error) {
    if (error instanceof AppError) {
      await reply(runtime, chatId, errorText(t, error))
      return
    }
    throw error
  }
}

async function handleList(
  runtime: TelegramRuntime,
  chatId: string,
  link: Awaited<ReturnType<typeof getLinkByChat>>,
  locale: Locale,
) {
  const t = getServerT(locale)
  if (!link) {
    await reply(runtime, chatId, t('telegram:status.needBind'))
    return
  }

  const items = await listMailboxes(link.userId)
  await reply(
    runtime,
    chatId,
    renderMailboxList(items, locale),
    mailboxKeyboard(items, t),
  )
}

function mailboxKeyboard(
  items: Awaited<ReturnType<typeof listMailboxes>>,
  t: ServerT,
): InlineKeyboard {
  const keyboard: InlineKeyboard = items
    .slice(0, MAX_LISTED_MAILBOXES)
    .map((item) => [
      {
        text: truncateText(
          `${item.unreadCount > 0 ? `(${item.unreadCount}) ` : ''}${item.address}`,
          56,
        ),
        callback_data: `b:${item.id}`,
      },
    ])
  keyboard.push([
    { text: t('telegram:commands.newAlias'), callback_data: 'new:temp' },
  ])
  return keyboard
}

/* --------------------------------------------------------------- callback */

async function handleCallback(
  runtime: TelegramRuntime,
  query: TgCallbackQuery,
) {
  const chatId = query.message ? String(query.message.chat.id) : ''
  const messageId = query.message?.message_id
  const data = query.data ?? ''

  if (!chatId) {
    await answerCallbackQuery(runtime.token, query.id)
    return
  }

  const earlyLocale = resolveLocale(query.from)
  const earlyT = getServerT(earlyLocale)

  if (query.message?.chat.type !== 'private') {
    await answerCallbackQuery(
      runtime.token,
      query.id,
      earlyT('telegram:status.privateOnly'),
    )
    return
  }

  const [action, ...rest] = data.split(':')
  const arg = rest.join(':')

  // 「标记已读」先把事做完再回 toast，其余先停掉 loading
  if (action === 'r') {
    const link = await getLinkByChat(chatId)
    if (!link) {
      await answerCallbackQuery(
        runtime.token,
        query.id,
        earlyT('telegram:status.bindFirst'),
      )
      return
    }
    const t = getServerT(resolveLocale(query.from, link))
    const blockedRead = await blockedReason(link, t)
    if (blockedRead) {
      await answerCallbackQuery(runtime.token, query.id, blockedRead)
      return
    }
    await markRead(link.userId, arg, true)
    await answerCallbackQuery(
      runtime.token,
      query.id,
      t('telegram:status.markedRead'),
    )
    return
  }

  await answerCallbackQuery(runtime.token, query.id)

  const link = await getLinkByChat(chatId)
  const locale = resolveLocale(query.from, link)
  const t = getServerT(locale)
  if (!link) {
    await replaceMessage(
      runtime,
      chatId,
      messageId,
      t('telegram:status.needBind'),
    )
    return
  }

  const blocked = await blockedReason(link, t)
  if (blocked && action !== 'unbind') {
    await replaceMessage(runtime, chatId, messageId, blocked)
    return
  }

  switch (action) {
    case 'b':
      await guard(runtime, chatId, messageId, t, () =>
        showMailbox(runtime, chatId, messageId, link.userId, arg, locale),
      )
      return

    case 'd':
      await guard(runtime, chatId, messageId, t, () =>
        showMessage(runtime, chatId, messageId, link.userId, arg, locale),
      )
      return

    case 'l':
      await handleList(runtime, chatId, link, locale)
      return

    case 'new':
      await handleNew(runtime, chatId, link, undefined, locale)
      return

    case 'rm':
      await guard(runtime, chatId, messageId, t, () =>
        confirmRemove(runtime, chatId, messageId, link.userId, arg, locale),
      )
      return

    case 'rmy':
      await guard(runtime, chatId, messageId, t, () =>
        doRemove(runtime, chatId, messageId, link.userId, arg, locale),
      )
      return

    case 'rmn':
      await replaceMessage(
        runtime,
        chatId,
        messageId,
        t('telegram:status.cancelled'),
        [[{ text: t('telegram:commands.backToList'), callback_data: 'l:0' }]],
      )
      return

    case 'unbind':
      if (arg === 'yes') {
        await unbindChat(chatId, link.userId)
        await replaceMessage(
          runtime,
          chatId,
          messageId,
          t('telegram:status.unbound'),
        )
      }
      return

    default:
      await replaceMessage(
        runtime,
        chatId,
        messageId,
        t('telegram:status.expiredAction'),
      )
  }
}

async function showMailbox(
  runtime: TelegramRuntime,
  chatId: string,
  messageId: number | undefined,
  userId: string,
  mailboxId: string,
  locale: Locale,
) {
  const t = getServerT(locale)
  const box = await getMailboxOrThrow(userId, mailboxId, { allowExpired: true })
  const settings = await getSiteSettings()
  const { items } = await listMessages(userId, {
    mailboxId,
    folder: 'inbox',
    limit: 5,
  })

  const text = [
    renderInboxPreview({
      address: box.address,
      items,
      timezone: settings.timezone,
      locale,
    }),
    box.kind === 'temp'
      ? `\n<i>${escapeHtml(t('telegram:kind.temp'))} · ${
          box.expiresAt
            ? escapeHtml(formatRemaining(box.expiresAt.getTime(), locale))
            : escapeHtml(t('telegram:inbox.retained'))
        }</i>`
      : '',
  ]
    .filter(Boolean)
    .join('\n')

  const keyboard: InlineKeyboard = items.map((item) => [
    {
      text: truncateText(
        `${item.isRead ? '' : '● '}${item.subject?.trim() || t('telegram:labels.noSubject')} — ${item.fromAddress}`,
        58,
      ),
      callback_data: `d:${item.id}`,
    },
  ])
  keyboard.push([
    { text: t('telegram:commands.backToList'), callback_data: 'l:0' },
  ])
  if (box.kind === 'temp') {
    keyboard.push([
      {
        text: t('telegram:commands.deleteAlias'),
        callback_data: `rm:${box.id}`,
      },
    ])
  }

  await replaceMessage(runtime, chatId, messageId, text, keyboard)
}

async function showMessage(
  runtime: TelegramRuntime,
  chatId: string,
  messageId: number | undefined,
  userId: string,
  targetMessageId: string,
  locale: Locale,
) {
  const t = getServerT(locale)
  const detail = await getMessage(userId, targetMessageId)
  await markRead(userId, targetMessageId, true)

  const settings = await getSiteSettings()
  const body =
    detail.text ?? (detail.html ? sanitizedHtmlToText(detail.html) : null)
  const text = renderMessageDetail({
    mailboxAddress: detail.mailboxAddress,
    subject: detail.subject,
    fromName: detail.fromName,
    fromAddress: detail.fromAddress,
    to: detail.to,
    receivedAt: detail.receivedAt,
    timezone: settings.timezone,
    body,
    attachmentCount: detail.attachmentCount,
    locale,
  })

  const keyboard: InlineKeyboard = []
  const siteUrl = (
    settings.siteUrl ??
    process.env.BETTER_AUTH_URL ??
    ''
  ).replace(/\/$/, '')
  if (siteUrl) {
    keyboard.push([
      {
        text: t('telegram:commands.openInWeb'),
        url: `${siteUrl}/mail/${targetMessageId}`,
      },
    ])
  }
  keyboard.push([
    {
      text: t('telegram:commands.openMailbox'),
      callback_data: `b:${detail.mailboxId}`,
    },
    { text: t('telegram:commands.myMailboxes'), callback_data: 'l:0' },
  ])

  await replaceMessage(runtime, chatId, messageId, text, keyboard)
}

async function confirmRemove(
  runtime: TelegramRuntime,
  chatId: string,
  messageId: number | undefined,
  userId: string,
  mailboxId: string,
  locale: Locale,
) {
  const t = getServerT(locale)
  const box = await getMailboxOrThrow(userId, mailboxId, { allowExpired: true })
  if (box.kind !== 'temp') {
    await replaceMessage(
      runtime,
      chatId,
      messageId,
      t('telegram:commands.removeOnlyTemp'),
    )
    return
  }

  await replaceMessage(
    runtime,
    chatId,
    messageId,
    t('telegram:commands.removeConfirm', { address: escapeHtml(box.address) }),
    [
      [
        {
          text: t('telegram:commands.removeConfirmYes'),
          callback_data: `rmy:${box.id}`,
        },
        {
          text: t('telegram:commands.removeCancel'),
          callback_data: 'rmn:0',
        },
      ],
    ],
  )
}

async function doRemove(
  runtime: TelegramRuntime,
  chatId: string,
  messageId: number | undefined,
  userId: string,
  mailboxId: string,
  locale: Locale,
) {
  const t = getServerT(locale)
  const box = await getMailboxOrThrow(userId, mailboxId, { allowExpired: true })
  if (box.kind !== 'temp') {
    await replaceMessage(
      runtime,
      chatId,
      messageId,
      t('telegram:commands.removeOnlyTempHere'),
    )
    return
  }

  await removeMailbox(userId, mailboxId)
  await replaceMessage(
    runtime,
    chatId,
    messageId,
    t('telegram:commands.removeDeleted', { address: escapeHtml(box.address) }),
    [[{ text: t('telegram:commands.backToList'), callback_data: 'l:0' }]],
  )
}

/* ----------------------------------------------------------------- utils */

/** 预期内的业务错误（邮箱不存在/已失效）直接回显给用户，不用抛到顶层 */
async function guard(
  runtime: TelegramRuntime,
  chatId: string,
  messageId: number | undefined,
  t: ServerT,
  run: () => Promise<void>,
) {
  try {
    await run()
  } catch (error) {
    if (error instanceof AppError) {
      await replaceMessage(runtime, chatId, messageId, errorText(t, error), [
        [{ text: t('telegram:commands.backToList'), callback_data: 'l:0' }],
      ])
      return
    }
    throw error
  }
}

async function reply(
  runtime: TelegramRuntime,
  chatId: string,
  text: string,
  keyboard?: InlineKeyboard,
) {
  await sendMessage(runtime.token, { chatId, text, keyboard })
}

/**
 * 原地编辑具有幂等性：成功后的状态写入若失败，重试编辑相同内容可安全收敛。
 * 其它编辑错误必须抛出，不能再用新消息掩盖失败；回复文本本身仍可能在重试时重复。
 */
async function replaceMessage(
  runtime: TelegramRuntime,
  chatId: string,
  messageId: number | undefined,
  text: string,
  keyboard?: InlineKeyboard,
) {
  if (messageId) {
    try {
      await editMessageText(runtime.token, {
        chatId,
        messageId,
        text,
        keyboard,
      })
      return
    } catch (error) {
      if (
        error instanceof TelegramError &&
        /message is not modified/i.test(error.message)
      ) {
        return
      }
      throw error
    }
  }

  // 回调没有可编辑的原消息时，只能发送新消息；重试可能产生重复提示。
  await sendMessage(runtime.token, { chatId, text, keyboard })
}
