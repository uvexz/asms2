import { z } from 'zod'

import { AppError, logError } from '#/server/errors'
import { MAILBOX_SENDER_NAME_MAX_LENGTH } from '#/lib/limits'

export const DEFAULT_MAX_JSON_CHARS = 1024 * 1024

export function apiErrorResponse(error: unknown): Response {
  if (error instanceof AppError) {
    return Response.json(
      { ok: false, error: { code: error.code, message: error.message } },
      { status: error.status },
    )
  }
  logError('[api/v1]', error)
  return Response.json(
    {
      ok: false,
      error: { code: 'internal', message: '服务器内部错误，请稍后重试' },
    },
    { status: 500 },
  )
}

export function parseSchema<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  throw new AppError('validation_failed', '请求参数不合法', 400, result.error)
}

/**
 * 在解析前同时约束 Content-Length 与实际读取的 UTF-16 字符数。
 * 流式读取会在完整 JSON 进入内存前停止，不依赖请求方诚实上报长度。
 */
export async function parseJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>,
  maxChars = DEFAULT_MAX_JSON_CHARS,
): Promise<T> {
  let body: string
  try {
    body = await readLimitedText(request, maxChars)
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError('validation_failed', '无法读取请求内容')
  }

  let input: unknown
  try {
    input = JSON.parse(body)
  } catch {
    throw new AppError('validation_failed', '请求内容必须是合法 JSON')
  }
  return parseSchema(schema, input)
}

export async function readLimitedText(
  request: Request,
  maxChars: number,
): Promise<string> {
  // 先看 Content-Length：诚实上报的超大请求直接拒，不用先把流读进内存。
  // 字节数总是 ≥ UTF-16 字符数，所以这个判断偏保守，不会误拒合法请求；
  // 谎报或用 chunked 绕过时仍由下面的流式上限兜住。
  const contentLength = request.headers.get('content-length')
  if (contentLength !== null) {
    const bytes = Number(contentLength)
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
      throw new AppError('validation_failed', 'Content-Length 不合法')
    }
    if (bytes > maxChars) {
      throw new AppError('validation_failed', '请求内容过大', 413)
    }
  }

  // Request.body is nullable for a request without a payload; empty input is invalid JSON.
  if (request.body === null) return ''

  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let done = false
  try {
    while (!done) {
      const chunk = await reader.read()
      done = chunk.done
      text += decoder.decode(chunk.value, { stream: !done })
      if (text.length > maxChars) {
        await reader.cancel()
        throw new AppError('validation_failed', '请求内容过大', 413)
      }
    }
  } finally {
    reader.releaseLock()
  }
  if (text.length > maxChars) {
    throw new AppError('validation_failed', '请求内容过大', 413)
  }
  return text
}

export const createMailboxSchema = z.object({
  kind: z.enum(['permanent', 'temp']),
  // 前缀长度由 validateLocalPart 按等级最短长度与全站 32 位上限再校验,这里只挡超长载荷
  localPart: z.string().min(1).max(64),
  domainId: z.string().optional(),
  displayName: z.string().trim().max(MAILBOX_SENDER_NAME_MAX_LENGTH).optional(),
})

export const apiCreateMailboxSchema = z
  .object({
    kind: z.enum(['permanent', 'temp', 'agent']).default('permanent'),
    localPart: z.string().min(1).max(64).optional(),
    domainId: z.string().optional(),
    domain: z.string().trim().min(1).max(253).optional(),
    displayName: z
      .string()
      .trim()
      .max(MAILBOX_SENDER_NAME_MAX_LENGTH)
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind !== 'agent' && !value.localPart) {
      ctx.addIssue({
        code: 'custom',
        path: ['localPart'],
        message: '创建主邮箱或别名邮箱时必须提供 localPart',
      })
    }
    if (value.domain && value.kind !== 'agent') {
      ctx.addIssue({
        code: 'custom',
        path: ['domain'],
        message: 'domain 字段仅用于创建 Agent 邮箱，其他类型请使用 domainId',
      })
    }
  })

export const apiUpdateMessageSchema = z.object({
  id: z.string().min(1).max(200),
  isRead: z.boolean(),
})

/** 配置主邮箱发件名；null 表示清空并回退到用户昵称。 */
export const updateMailboxSenderNameSchema = z.object({
  id: z.string().min(1).max(64),
  senderName: z.string().trim().max(MAILBOX_SENDER_NAME_MAX_LENGTH).nullable(),
})

/**
 * addy.io 兼容的创建别名请求。Bitwarden 只会发 domain + description,
 * 两者都按可选处理(domain 缺省时回落到站点默认别名域)。
 */
export const apiAliasCreateSchema = z.object({
  domain: z.preprocess(
    (value) => (value === '' || value === null ? undefined : value),
    z
      .string()
      .trim()
      .min(1)
      .max(253)
      .regex(/^@?[a-z0-9.-]+$/i, '域名格式不正确')
      .optional(),
  ),
  description: z.preprocess(
    (value) => (value === '' || value === null ? undefined : value),
    z.string().trim().min(1).max(200).optional(),
  ),
})

// 收件人总数在 sendMail 里按 to + cc + bcc 合并校验；这里只挡住超大载荷。
export const recipientField = z.union([
  z.string().max(4_000),
  z.array(z.string().max(320)).max(20),
])

export const sendSchema = z.object({
  fromMailboxId: z.string(),
  /** 调用方提供时稳定复用；缺省时先由服务端建立业务请求。 */
  idempotencyKey: z
    .string()
    .min(8)
    .max(200)
    .regex(/^[^\s/]+(?:\/[^\s/]+){0,4}$/, '幂等键格式不正确')
    .optional(),
  inReplyTo: z.string().min(1).max(64).optional(),
  to: recipientField,
  cc: recipientField.optional(),
  bcc: recipientField.optional(),
  subject: z.string().max(200).optional(),
  text: z.string().max(100_000).optional(),
  html: z.string().max(200_000).optional(),
  attachments: z
    .array(
      z.object({
        filename: z.string().min(1).max(200),
        // 10MB 附件的 base64 约 13.4M 字符，留一点余量。
        content: z.string().max(14_000_000),
        contentType: z.string().max(100).optional(),
      }),
    )
    .max(3)
    .optional(),
})

/** 绑定邮箱的 API Key 可从作用域取得发件邮箱，不要求请求体重复提供。 */
export const apiSendSchema = sendSchema.extend({
  fromMailboxId: sendSchema.shape.fromMailboxId.optional(),
})

export const messageFolderSchema = z.enum([
  'inbox',
  'sent',
  'trash',
  'spam',
  'archive',
])

export const listMessagesSchema = z.object({
  mailboxId: z.string().optional(),
  // 面板支持跨文件夹的星标 / 未读视图；API 仍只暴露真实 folder
  folder: z.enum([...messageFolderSchema.options, 'starred', 'unread']),
  q: z.string().max(100).optional(),
  cursor: z.string().optional(),
})

const optionalQueryString = <T>(schema: z.ZodType<T>) =>
  z.preprocess(
    (value) => (value === null || value === '' ? undefined : value),
    schema.optional(),
  )

export const apiMessagesQuerySchema = z.object({
  id: optionalQueryString(z.string().min(1).max(200)),
  mailboxId: optionalQueryString(z.string().min(1).max(200)),
  after: optionalQueryString(z.coerce.number().int().positive()),
  folder: optionalQueryString(messageFolderSchema).default('inbox'),
  q: optionalQueryString(z.string().max(100)),
  cursor: optionalQueryString(z.string().max(200)),
  limit: optionalQueryString(z.coerce.number().int().min(1).max(50)).default(
    30,
  ),
  // thread 按会话折叠；flat 扁平逐封返回。Agent Key 缺省 flat，其他调用方缺省 thread。
  view: optionalQueryString(z.enum(['thread', 'flat'])),
})

export const updateMessageSchema = z.object({
  id: z.string(),
  isRead: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  folder: messageFolderSchema.optional(),
})

export const blockKindSchema = z.enum(['address', 'domain'])

/** 手动新增可用的全部类型；不传时服务端按输入自动判断 */
export const blockEntryKindSchema = z.enum(['address', 'domain', 'pattern'])

/** 设置页手动新增：值由服务端归一化并校验，这里只挡空值与超长载荷 */
export const addBlockEntrySchema = z.object({
  kind: blockEntryKindSchema.optional(),
  value: z.string().trim().min(1).max(320),
})

/** 邮件详情拉黑：只传邮件 ID 与类型，发件人由服务端按归属取出 */
export const blockMessageSenderSchema = z.object({
  messageId: z.string().min(1).max(200),
  kind: blockKindSchema,
})

export const removeBlockEntrySchema = z.object({
  id: z.string().min(1).max(200),
})

export const inboundRuleActionSchema = z.enum([
  'archive',
  'star',
  'mark_read',
  'trash',
])

/** 收件规则：match 自动判断类型并由服务端归一化 */
export const addInboundRuleSchema = z.object({
  match: z.string().trim().min(1).max(320),
  subjectContains: z.string().trim().max(200).optional(),
  action: inboundRuleActionSchema,
})

export const removeInboundRuleSchema = z.object({
  id: z.string().min(1).max(200),
})

export const spamActionSchema = z.enum(['spam', 'trash', 'archive', 'reject'])

/** 反垃圾设置：baseUrl / model / apiKey 留空表示沿用已保存的值 */
export const saveSpamFilterSchema = z.object({
  enabled: z.boolean(),
  baseUrl: z.string().trim().max(500).optional(),
  model: z.string().trim().max(120).optional(),
  action: spamActionSchema,
  apiKey: z.string().trim().max(400).optional(),
  clearApiKey: z.boolean().optional(),
})

/** 测试模型：允许直接用当前表单值，apiKey 留空则复用已保存的 Key */
export const testSpamFilterSchema = z.object({
  baseUrl: z.string().trim().max(500).optional(),
  model: z.string().trim().max(120).optional(),
  apiKey: z.string().trim().max(400).optional(),
})

/** 决策模型处理记录分页 */
export const listSpamDecisionsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).max(100_000).optional(),
  cursor: z.string().max(200).optional(),
})
