import { and, asc, eq, inArray, ne } from 'drizzle-orm'

import { db } from '#/db/client'
import { attachment, mailbox, message, messageBody } from '#/db/schema'
import { AppError } from '#/server/errors'
import { getActiveStorage } from '#/server/storage/config'
import { presignGet } from '#/server/storage/s3'

import { getMailboxOrThrow, visibleMailboxFilter } from './mailbox'
import { parseStoredHeaders } from './content'

const MAX_EXPORT_MESSAGES = 5_000
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
const CRLF = '\r\n'

type MessageRow = typeof message.$inferSelect
type BodyRow = typeof messageBody.$inferSelect | null
type AttachmentRow = typeof attachment.$inferSelect

export interface ExportResult {
  filename: string
  content: string
  /** 无法读取内容的附件数量（未转存或对象存储不可用） */
  omittedAttachments: number
}

interface LoadedAttachment {
  filename: string
  contentType: string
  content: Buffer
}

function sanitizeFilename(value: string, fallback: string): string {
  const cleaned = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
    .slice(0, 120)
  return cleaned || fallback
}

function encodeHeaderValue(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim()
  if (/^[\x20-\x7e]*$/.test(clean)) return clean
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`
}

function addressHeader(name: string | null, address: string): string {
  const safeAddress = address.replace(/[\r\n<>]/g, '')
  if (!name) return safeAddress
  return `${encodeHeaderValue(name)} <${safeAddress}>`
}

function headerValue(
  headers: Record<string, string> | null,
  name: string,
): string | null {
  if (!headers) return null
  const found = Object.entries(headers).find(
    ([key]) => key.toLowerCase() === name.toLowerCase(),
  )?.[1]
  return found ? found.replace(/[\r\n]+/g, ' ').slice(0, 2_000) : null
}

function parseAddressArray(raw: string | null): string[] {
  if (!raw) return []
  try {
    const value = JSON.parse(raw) as unknown
    if (!Array.isArray(value)) return []
    return value
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
  } catch {
    return []
  }
}

function base64Body(buffer: Buffer): string {
  return buffer.toString('base64').replace(/(.{76})/g, `$1${CRLF}`)
}

function leafPart(
  contentType: string,
  content: Buffer,
  extraHeaders: string[] = [],
): { headers: string[]; body: string } {
  return {
    headers: [
      `Content-Type: ${contentType}`,
      'Content-Transfer-Encoding: base64',
      ...extraHeaders,
    ],
    body: base64Body(content),
  }
}

function bodyEntity(
  m: MessageRow,
  body: BodyRow,
): { headers: string[]; body: string } {
  const text = body?.textBody ?? null
  const html = body?.htmlSanitized ?? null

  if (text && html) {
    const boundary = `asms2-alt-${m.id}`
    const textPart = leafPart('text/plain; charset=utf-8', Buffer.from(text))
    const htmlPart = leafPart('text/html; charset=utf-8', Buffer.from(html))
    return {
      headers: [`Content-Type: multipart/alternative; boundary="${boundary}"`],
      body: [
        `--${boundary}`,
        ...textPart.headers,
        '',
        textPart.body,
        `--${boundary}`,
        ...htmlPart.headers,
        '',
        htmlPart.body,
        `--${boundary}--`,
        '',
      ].join(CRLF),
    }
  }

  if (html) {
    return leafPart('text/html; charset=utf-8', Buffer.from(html))
  }
  return leafPart(
    'text/plain; charset=utf-8',
    Buffer.from(body?.textBody ?? ''),
  )
}

async function loadAttachments(
  rows: AttachmentRow[],
): Promise<{ items: LoadedAttachment[]; omitted: number }> {
  if (rows.length === 0) return { items: [], omitted: 0 }
  const storage = await getActiveStorage()
  if (!storage) return { items: [], omitted: rows.length }

  const items: LoadedAttachment[] = []
  let omitted = 0
  let total = 0

  for (const row of rows) {
    if (!row.storageKey || total >= MAX_ATTACHMENT_BYTES) {
      omitted += 1
      continue
    }
    try {
      const url = presignGet(storage.settings, row.storageKey, {
        expiresIn: 60,
      })
      const response = await fetch(url)
      if (!response.ok) {
        omitted += 1
        continue
      }
      const buffer = Buffer.from(await response.arrayBuffer())
      if (total + buffer.length > MAX_ATTACHMENT_BYTES) {
        omitted += 1
        continue
      }
      total += buffer.length
      items.push({
        filename: row.filename,
        contentType: row.contentType || 'application/octet-stream',
        content: buffer,
      })
    } catch {
      omitted += 1
    }
  }

  return { items, omitted }
}

function buildRawMessage(
  m: MessageRow,
  body: BodyRow,
  mailboxAddress: string,
  attachments: LoadedAttachment[],
  omitted: number,
): string {
  const headers = body?.headersJson
    ? parseStoredHeaders(body.headersJson)
    : null
  const entity = bodyEntity(m, body)
  const parts: string[] = []

  if (attachments.length > 0) {
    const boundary = `asms2-mixed-${m.id}`
    const lines = [
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      ...entity.headers,
      '',
      entity.body,
    ]
    for (const item of attachments) {
      const name = sanitizeFilename(item.filename, 'attachment')
      const asciiName = name.replace(/[^\x20-\x7e]+/g, '_')
      const leaf = leafPart(
        `${item.contentType}; name="${asciiName.replace(/"/g, '_')}"`,
        item.content,
        [
          `Content-Disposition: attachment; filename="${asciiName.replace(/"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        ],
      )
      lines.push(`--${boundary}`, ...leaf.headers, '', leaf.body)
    }
    lines.push(`--${boundary}--`, '')
    parts.push(...lines)
  } else {
    parts.push(...entity.headers, '', entity.body)
  }

  const topHeaders = [
    `From: ${addressHeader(m.fromName, m.fromAddress)}`,
    `To: ${parseAddressArray(m.toJson).join(', ') || 'undisclosed-recipients:;'}`,
    ...(parseAddressArray(m.ccJson).length > 0
      ? [`Cc: ${parseAddressArray(m.ccJson).join(', ')}`]
      : []),
    `Subject: ${encodeHeaderValue(m.subject || '(无主题)')}`,
    `Date: ${new Date((m.receivedAt ?? m.createdAt).getTime()).toUTCString()}`,
    `Message-ID: ${m.internetMessageId || `<${m.id}@${mailboxAddress.split('@')[1] || 'localhost'}>`}`,
    ...(parseAddressArray(m.replyToJson).length > 0
      ? [`Reply-To: ${parseAddressArray(m.replyToJson).join(', ')}`]
      : []),
    ...(headerValue(headers, 'in-reply-to')
      ? [`In-Reply-To: ${headerValue(headers, 'in-reply-to')}`]
      : []),
    ...(headerValue(headers, 'references')
      ? [`References: ${headerValue(headers, 'references')}`]
      : []),
    'MIME-Version: 1.0',
    `X-ASMS2-Mailbox: ${mailboxAddress.replace(/[\r\n]/g, '')}`,
    `X-ASMS2-Folder: ${m.folder}`,
    ...(omitted > 0
      ? [
          `X-ASMS2-Export-Note: ${omitted} attachment(s) omitted because their content is not stored locally`,
        ]
      : []),
    ...parts,
  ]

  return topHeaders.join(CRLF) + CRLF
}

async function loadBody(messageId: string) {
  return (
    (
      await db
        .select()
        .from(messageBody)
        .where(eq(messageBody.messageId, messageId))
        .limit(1)
    ).at(0) ?? null
  )
}

export async function buildEml(
  userId: string,
  messageId: string,
): Promise<ExportResult> {
  const row = (
    await db
      .select({
        message,
        mailboxAddress: mailbox.address,
      })
      .from(message)
      .innerJoin(mailbox, eq(mailbox.id, message.mailboxId))
      .where(
        and(
          eq(message.id, messageId),
          eq(message.userId, userId),
          eq(mailbox.userId, userId),
          visibleMailboxFilter(),
        ),
      )
      .limit(1)
  ).at(0)
  if (!row) throw new AppError('not_found', '邮件不存在', 404)

  const body = await loadBody(messageId)
  const attachmentRows = await db
    .select()
    .from(attachment)
    .where(eq(attachment.messageId, messageId))
  const loaded = await loadAttachments(attachmentRows)
  const content = buildRawMessage(
    row.message,
    body,
    row.mailboxAddress,
    loaded.items,
    loaded.omitted,
  )

  return {
    filename: `${sanitizeFilename(row.message.subject || 'message', 'message')}.eml`,
    content,
    omittedAttachments: loaded.omitted,
  }
}

export async function buildMbox(
  userId: string,
  mailboxId: string,
  folder: string | undefined,
): Promise<ExportResult & { count: number }> {
  const box = await getMailboxOrThrow(userId, mailboxId, {
    allowDisabled: true,
  })

  const conditions = [
    eq(message.userId, userId),
    eq(message.mailboxId, mailboxId),
    ne(message.folder, 'trash'),
  ]
  if (folder && folder !== 'all') {
    conditions.push(eq(message.folder, folder as MessageRow['folder']))
  }

  const rows = await db
    .select({ message, body: messageBody })
    .from(message)
    .leftJoin(messageBody, eq(messageBody.messageId, message.id))
    .where(and(...conditions))
    .orderBy(asc(message.receivedAt), asc(message.id))
    .limit(MAX_EXPORT_MESSAGES + 1)

  if (rows.length > MAX_EXPORT_MESSAGES) {
    throw new AppError(
      'validation_failed',
      `单个邮箱最多导出 ${MAX_EXPORT_MESSAGES} 封邮件，请按文件夹分批导出`,
      413,
    )
  }

  const attachmentsByMessage = new Map<string, AttachmentRow[]>()
  if (rows.length > 0) {
    const ids = rows.map((row) => row.message.id)
    const attachmentRows = await db
      .select()
      .from(attachment)
      .where(inArray(attachment.messageId, ids))
    for (const row of attachmentRows) {
      const list = attachmentsByMessage.get(row.messageId) ?? []
      list.push(row)
      attachmentsByMessage.set(row.messageId, list)
    }
  }

  let omittedAttachments = 0
  const blocks: string[] = []
  for (const row of rows) {
    const loaded = await loadAttachments(
      attachmentsByMessage.get(row.message.id) ?? [],
    )
    omittedAttachments += loaded.omitted
    const raw = buildRawMessage(
      row.message,
      row.body,
      box.address,
      loaded.items,
      loaded.omitted,
    )
    const envelopeDate = new Date(
      (row.message.receivedAt ?? row.message.createdAt).getTime(),
    )
      .toUTCString()
      .replace(',', '')
    blocks.push(
      `From ${row.message.fromAddress} ${envelopeDate}${CRLF}${raw}${CRLF}`,
    )
  }

  const address = box.address.replace(/[^a-z0-9.@_-]/gi, '_')
  const date = new Date().toISOString().slice(0, 10)
  return {
    filename: `${address}-${date}.mbox`,
    content: blocks.join(''),
    count: rows.length,
    omittedAttachments,
  }
}

export { MAX_EXPORT_MESSAGES }
