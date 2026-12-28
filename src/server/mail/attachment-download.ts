import { and, eq } from 'drizzle-orm'

import { db } from '#/db/client'
import { attachment, mailbox, message } from '#/db/schema'
import { AppError } from '#/server/errors'
import { getProviderById } from '#/server/mail/provider-config'
import { visibleMailboxFilter } from '#/server/mail/mailbox'
import type { MailboxKind } from '#/server/mail/mailbox'
import { ProviderError } from '#/server/providers'
import { getActiveStorage } from '#/server/storage/config'
import { presignGet, putObject, uriEncode } from '#/server/storage/s3'

/** 预签名链接有效期；只给本次点击用 */
const LINK_TTL_SECONDS = 300

/** 浏览器可能直接渲染的类型一律按二进制下发 */
const RISKY_TYPES = /html|svg|xml|javascript|ecmascript/i

export function contentDisposition(filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]|["\\]/g, '_') || 'attachment'
  return `attachment; filename="${fallback}"; filename*=UTF-8''${uriEncode(filename)}`
}

export function safeContentType(type: string | null | undefined): string {
  if (!type || RISKY_TYPES.test(type)) return 'application/octet-stream'
  return type
}

function mb(bytes: number) {
  return `${Math.round(bytes / 1024 / 1024)} MB`
}

/**
 * 返回一个短时有效的 S3 下载链接。
 * 首次下载：向服务商拉取 → 写入 S3 → 记录 storage_key；之后直接签名。
 * 对象键由 messageId/attachmentId 决定，并发首次下载只会重复写同一个对象，不会产生垃圾。
 */
export async function resolveAttachmentDownload(
  userId: string,
  attachmentId: string,
  options: { mailboxKind?: MailboxKind; mailboxId?: string } = {},
): Promise<string> {
  const storage = await getActiveStorage()
  if (!storage) {
    throw new AppError('not_implemented', '管理员尚未开启附件下载', 404)
  }

  const row = (
    await db
      .select({
        att: attachment,
        direction: message.direction,
        providerMessageId: message.providerMessageId,
        providerConfigId: message.providerConfigId,
      })
      .from(attachment)
      .innerJoin(message, eq(message.id, attachment.messageId))
      .innerJoin(mailbox, eq(mailbox.id, message.mailboxId))
      .where(
        and(
          eq(attachment.id, attachmentId),
          eq(message.userId, userId),
          eq(mailbox.userId, userId),
          visibleMailboxFilter(),
          options.mailboxKind
            ? eq(mailbox.kind, options.mailboxKind)
            : undefined,
          options.mailboxId ? eq(mailbox.id, options.mailboxId) : undefined,
        ),
      )
      .limit(1)
  ).at(0)

  // 不区分「不存在」与「不是你的」，避免枚举
  if (!row) throw new AppError('not_found', '附件不存在', 404)

  const { att } = row
  const { settings, row: cfg } = storage
  let key = att.storageKey

  if (!key) {
    if (
      row.direction !== 'inbound' ||
      !att.providerAttachmentId ||
      !row.providerMessageId
    ) {
      throw new AppError('not_found', '该附件没有保存内容，无法下载', 404)
    }
    if (att.size > cfg.maxAttachmentBytes) {
      throw new AppError(
        'validation_failed',
        `附件超过 ${mb(cfg.maxAttachmentBytes)} 的下载上限`,
        413,
      )
    }

    const { provider, runtime } = await getProviderById(row.providerConfigId)
    if (!provider.getAttachment) {
      throw new AppError('not_implemented', '当前服务商暂不支持下载附件', 501)
    }

    let content: Awaited<ReturnType<NonNullable<typeof provider.getAttachment>>>
    try {
      content = await provider.getAttachment(
        {
          providerMessageId: row.providerMessageId,
          providerAttachmentId: att.providerAttachmentId,
          maxBytes: cfg.maxAttachmentBytes,
        },
        runtime,
      )
    } catch (error) {
      if (error instanceof ProviderError) {
        throw new AppError(
          error.retryable ? 'provider_retryable' : 'provider_error',
          '从服务商获取附件失败，请稍后重试',
          502,
        )
      }
      throw error
    }

    key = `${cfg.keyPrefix}${att.messageId}/${att.id}`
    await putObject(
      settings,
      key,
      content.body,
      content.contentType || att.contentType || 'application/octet-stream',
    )
    await db
      .update(attachment)
      .set({ storageKey: key })
      .where(eq(attachment.id, att.id))
  }

  return presignGet(settings, key, {
    expiresIn: LINK_TTL_SECONDS,
    query: {
      'response-content-disposition': contentDisposition(att.filename),
      'response-content-type': safeContentType(att.contentType),
    },
  })
}
