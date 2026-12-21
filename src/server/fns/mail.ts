import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

import { requireVerifiedUser } from '#/server/auth/guards'
import { attempt } from '#/server/errors'
import {
  addBlockEntrySchema,
  addInboundRuleSchema,
  blockMessageSenderSchema,
  createMailboxSchema,
  listMessagesSchema,
  listSpamDecisionsSchema,
  removeBlockEntrySchema,
  removeInboundRuleSchema,
  saveSpamFilterSchema,
  sendSchema,
  testSpamFilterSchema,
  updateMailboxSenderNameSchema,
  updateMessageSchema,
} from '#/server/mail/validation'
import {
  addBlockEntry,
  addInboundRule,
  blockSenderOfMessage,
  listBlockEntries,
  listInboundRules,
  removeBlockEntry,
  removeInboundRule,
} from '#/server/mail/blocklist'
import {
  createMailbox,
  listMailboxes,
  listSelectableDomains,
  removeMailbox,
  updateMailboxSenderName,
} from '#/server/mail/mailbox'
import { getTempCreateCountThisHour } from '#/server/mail/mailbox-quota'
import {
  getMessage,
  listMessages,
  listThread,
  updateMessage,
} from '#/server/mail/message'
import {
  getPermanentMailboxCount,
  getSendUsage,
  usageDateFor,
} from '#/server/mail/quota'
import {
  getOutboundRequestStatus,
  listUncertainSends,
  sendMail,
} from '#/server/mail/send'
import {
  getSpamFilterView,
  listSpamDecisions,
  saveSpamFilter,
  testSpamFilter,
} from '#/server/mail/spam'
import { getAutoUpgradeStatus } from '#/server/level-upgrade'
import { listUpgradePaths, resolveUserCapabilitiesById } from '#/server/levels'
import { getSiteSettings } from '#/server/settings'

export const listMailboxesFn = createServerFn({ method: 'GET' })
  .validator((data: unknown) =>
    z
      .object({
        offset: z.number().int().min(0).max(100_000).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return listMailboxes(user.id, data.offset ?? 0)
    }),
  )

export const createMailboxFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => createMailboxSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return createMailbox(user.id, {
        kind: data.kind,
        localPart: data.localPart,
        domainId: data.domainId,
        displayName: data.displayName,
        mailboxLimit: user.mailboxLimit,
        allowReserved: user.role === 'admin',
      })
    }),
  )

export const removeMailboxFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return removeMailbox(user.id, data.id)
    }),
  )

export const updateMailboxSenderNameFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => updateMailboxSenderNameSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return updateMailboxSenderName(user.id, data.id, data.senderName)
    }),
  )

export const listDomainsFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z.object({ kind: z.enum(['permanent', 'temp']) }).parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      // 始终返回可用域名:关闭「允许用户选择」只是锁住选择,不能让弹窗拿不到默认域
      // 传入 userId 让等级域名白名单生效
      return listSelectableDomains(data.kind, user.id)
    }),
  )

export const listMessagesFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => listMessagesSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return listMessages(user.id, data)
    }),
  )

export const getMessageFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return getMessage(user.id, data.id)
    }),
  )

export const getThreadFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z.object({ id: z.string().max(64) }).parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return listThread(user.id, data.id)
    }),
  )

export const updateMessageFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => updateMessageSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      // 三种变更合并为单条 UPDATE，避免串行写三次
      return updateMessage(user.id, data.id, {
        isRead: data.isRead,
        isStarred: data.isStarred,
        folder: data.folder,
      })
    }),
  )

export const sendMailFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => sendSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return sendMail(user, data)
    }),
  )

export const getQuotaFn = createServerFn({ method: 'GET' }).handler(async () =>
  attempt(async () => {
    const user = await requireVerifiedUser()
    const [settings, caps] = await Promise.all([
      getSiteSettings(),
      // 按 user.id 从数据库解析，避免会话字段缺失导致额度展示与实际执行不一致
      resolveUserCapabilitiesById(user.id),
    ])
    const sendLimit = caps.dailySendLimit
    const mailboxLimit = caps.permanentMailboxLimit
    const [sendUsage, mailboxUsed, tempUsed, upgradePaths, autoUpgrade] =
      await Promise.all([
        getSendUsage(user.id, sendLimit, usageDateFor(settings.timezone)),
        getPermanentMailboxCount(user.id),
        // 别名邮箱按自然小时限流，展示当前小时已创建数才能说明「还能建几个」
        getTempCreateCountThisHour(user.id),
        // 传解析后的能力：升级项要展示「升级后可得什么」，基线必须是用户实际生效的额度
        listUpgradePaths(caps),
        getAutoUpgradeStatus(user.id),
      ])
    return {
      ...sendUsage,
      mailboxUsed,
      mailboxLimit,
      tempCreatePerHour: caps.tempCreatePerHour,
      tempUsed,
      // 前缀最短长度按等级解析：个人设置展示、创建弹窗提示都要用
      permanentPrefixMin: caps.permanentPrefixMin,
      tempPrefixMin: caps.tempPrefixMin,
      level: caps.level
        ? {
            id: caps.level.id,
            name: caps.level.name,
            description: caps.level.description,
          }
        : null,
      allowSend: caps.allowSend,
      allowSendAttachments: caps.allowSendAttachments,
      allowAttachments: caps.allowAttachments,
      upgradePaths,
      autoUpgrade,
    }
  }),
)

export const getSendStatusFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        idempotencyKey: z.string().min(8).max(200),
        fromMailboxId: z.string(),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return getOutboundRequestStatus(
        user.id,
        data.idempotencyKey,
        data.fromMailboxId,
      )
    }),
  )

export const listUncertainSendsFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return listUncertainSends(user.id)
    }),
)

/* ---------------------------------------------------------------- 黑名单 */

export const listBlockEntriesFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return listBlockEntries(user.id)
    }),
)

export const addBlockEntryFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => addBlockEntrySchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return addBlockEntry(user.id, data)
    }),
  )

export const blockMessageSenderFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => blockMessageSenderSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return blockSenderOfMessage(user.id, data.messageId, data.kind)
    }),
  )

export const removeBlockEntryFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => removeBlockEntrySchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return removeBlockEntry(user.id, data.id)
    }),
  )

/* ---------------------------------------------------------------- 收件规则 */

export const listInboundRulesFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return listInboundRules(user.id)
    }),
)

export const addInboundRuleFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => addInboundRuleSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return addInboundRule(user.id, data)
    }),
  )

export const removeInboundRuleFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => removeInboundRuleSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return removeInboundRule(user.id, data.id)
    }),
  )

/* ---------------------------------------------------------------- 反垃圾 */

export const getSpamFilterFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return getSpamFilterView(user.id)
    }),
)

export const saveSpamFilterFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => saveSpamFilterSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return saveSpamFilter(user.id, data)
    }),
  )

export const testSpamFilterFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => testSpamFilterSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return testSpamFilter(user.id, data)
    }),
  )

export const listSpamDecisionsFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => listSpamDecisionsSchema.parse(data ?? {}))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      return listSpamDecisions(user.id, data)
    }),
  )
