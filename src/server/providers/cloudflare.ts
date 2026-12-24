import { createHash } from 'node:crypto'

import PostalMime from 'postal-mime'

import { formatAddress } from '#/lib/email-address'

import { asString } from './email-event'
import { verifyStandardSignature } from './signature'
import { ProviderError } from './types'
import type {
  InboundAttachmentMeta,
  InboundContent,
  MailProvider,
  OutboundMessage,
  ProviderRuntimeConfig,
  SendResult,
  VerifiedWebhookEvent,
} from './types'

/**
 * Cloudflare Email Routing（Email Service 的收件部分）。
 *
 * Cloudflare 没有「按 ID 拉取入站邮件」的接口，也没有标准的 Webhook 推送：
 * 管理员把本站生成的 Worker 代码部署到 Cloudflare，由 Worker 的 `email()`
 * handler 在收到邮件时把原始 MIME POST 回本站 Webhook。适配器在这里验签，
 * 用 postal-mime 解析原始邮件并归一为 `inbound` 事件。
 *
 * 现阶段只支持收件：没有发信 API，也不通过 Cloudflare API 管理域名。
 */
const PAYLOAD_VERSION = 1

interface WorkerAttachment {
  filename?: string | null
  mimeType?: string | null
  contentId?: string | null
  content: ArrayBuffer | Uint8Array | string
}

function base64Of(value: WorkerAttachment['content']): {
  base64: string
  size: number
} {
  const bytes =
    typeof value === 'string'
      ? new TextEncoder().encode(value)
      : value instanceof Uint8Array
        ? value
        : new Uint8Array(value)
  return {
    base64: Buffer.from(bytes).toString('base64'),
    size: bytes.byteLength,
  }
}

function mailboxAddress(
  value: { address?: string; name?: string; group?: unknown[] } | undefined,
): string | null {
  if (!value) return null
  if (typeof value.address === 'string' && value.address) {
    return formatAddress({ address: value.address, name: value.name })
  }
  if (Array.isArray(value.group)) {
    for (const item of value.group) {
      const address = mailboxAddress(
        item as { address?: string; name?: string; group?: unknown[] },
      )
      if (address) return address
    }
  }
  return null
}

function bareAddress(
  value: { address?: string; name?: string; group?: unknown[] } | undefined,
): string | null {
  if (!value) return null
  if (typeof value.address === 'string' && value.address) {
    return value.address.trim()
  }
  if (Array.isArray(value.group)) {
    for (const item of value.group) {
      const address = bareAddress(
        item as { address?: string; name?: string; group?: unknown[] },
      )
      if (address) return address
    }
  }
  return null
}

function addressesOf(
  values: { address?: string; name?: string; group?: unknown[] }[] | undefined,
): string[] {
  return (values ?? [])
    .map(bareAddress)
    .filter((value): value is string => Boolean(value))
}

function messageIdFor(params: {
  parsedMessageId: string | null
  headers: Record<string, string>
  from: string
  to: string[]
  subject: string | null
  receivedAt: string | null
  content: InboundContent
}): string {
  const declared =
    asString(params.parsedMessageId) ?? asString(params.headers['message-id'])
  if (declared) return declared

  // 没有 Message-ID 时按稳定字段生成：Cloudflare 重试可能改写 Received 等
  // 传输头，不能直接拿原始 MIME 做哈希。
  const attachmentKey = (params.content.attachments ?? [])
    .map((item) => `${item.filename}:${item.size}`)
    .join('|')
  const stable = [
    params.from,
    params.to.join(','),
    params.subject ?? '',
    params.receivedAt ?? '',
    params.content.text ?? '',
    params.content.html ?? '',
    attachmentKey,
  ].join('\n')
  return `cf_${createHash('sha256').update(stable).digest('hex').slice(0, 40)}`
}

export const cloudflareProvider: MailProvider = {
  kind: 'cloudflare',
  capabilities: {
    send: false,
    receive: true,
    domainApi: false,
    webhook: true,
  },
  requiresApiKey: false,

  async send(
    _message: OutboundMessage,
    _config: ProviderRuntimeConfig,
  ): Promise<SendResult> {
    throw new ProviderError(
      'Cloudflare Email Routing 现阶段仅支持收件，不能发信',
      { code: 'not_implemented' },
    )
  },

  async getInbound(
    _providerMessageId: string,
    _config: ProviderRuntimeConfig,
  ): Promise<InboundContent> {
    // Worker 在 Webhook 请求里已经带了完整原始邮件，正文不会被回查。
    throw new ProviderError('Cloudflare 入站正文随 Worker 请求提供', {
      code: 'not_implemented',
    })
  },

  async verifyWebhook(
    rawBody: string,
    headers: Record<string, string>,
    config: ProviderRuntimeConfig,
  ): Promise<VerifiedWebhookEvent> {
    if (!config.webhookSecret) {
      throw new ProviderError('未配置 Webhook 签名密钥', {
        code: 'webhook_secret_missing',
      })
    }

    verifyStandardSignature({
      rawBody,
      headers: {
        id: headers['webhook-id'],
        timestamp: headers['webhook-timestamp'],
        signature: headers['webhook-signature'],
      },
      // Worker 直接使用本站端点填写的那串密钥原文做 HMAC。
      keys: [Buffer.from(config.webhookSecret, 'utf8')],
      label: 'Cloudflare Worker',
    })

    let parsedPayload: unknown
    try {
      parsedPayload = JSON.parse(rawBody)
    } catch {
      throw new ProviderError('Cloudflare Worker 载荷不是合法 JSON', {
        code: 'invalid_payload',
      })
    }
    if (
      !parsedPayload ||
      typeof parsedPayload !== 'object' ||
      Array.isArray(parsedPayload)
    ) {
      throw new ProviderError('Cloudflare Worker 载荷格式不正确', {
        code: 'invalid_payload',
      })
    }
    const payload = parsedPayload as Record<string, unknown>
    if (payload.version !== PAYLOAD_VERSION) {
      throw new ProviderError('Cloudflare Worker 载荷版本不受支持', {
        code: 'invalid_payload',
      })
    }

    const envelopeFrom = asString(payload.from)
    const envelopeTo = asString(payload.to)
    const rawBase64 = asString(payload.raw)
    if (!envelopeFrom || !envelopeTo || !rawBase64) {
      throw new ProviderError('Cloudflare Worker 载荷缺少 from / to / raw', {
        code: 'invalid_payload',
      })
    }
    if (
      rawBase64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(rawBase64)
    ) {
      throw new ProviderError('Cloudflare Worker 原始邮件编码不合法', {
        code: 'invalid_payload',
      })
    }

    let parsed: Awaited<ReturnType<typeof PostalMime.parse>>
    try {
      parsed = await PostalMime.parse(
        new Uint8Array(Buffer.from(rawBase64, 'base64')),
        { attachmentEncoding: 'arraybuffer' },
      )
    } catch {
      throw new ProviderError('Cloudflare Worker 原始邮件解析失败', {
        code: 'invalid_payload',
      })
    }

    const headerMap: Record<string, string> = {}
    for (const header of parsed.headers) {
      const key = header.key.toLowerCase()
      const previous = headerMap[key]
      headerMap[key] = previous ? `${previous}, ${header.value}` : header.value
    }

    const attachments: InboundAttachmentMeta[] = parsed.attachments.map(
      (attachment, index) => {
        const { base64, size } = base64Of(attachment.content)
        return {
          providerAttachmentId: `cf_att_${index}`,
          filename: attachment.filename?.trim() || 'attachment',
          contentType: attachment.mimeType || 'application/octet-stream',
          size,
          contentId: attachment.contentId ?? null,
          inlineBase64: base64,
        }
      },
    )

    const from = mailboxAddress(parsed.from) ?? envelopeFrom
    // 信封收件人 + To 交给业务层做「一封邮件命中多个本站地址时只投第一个」的路由；
    // Cc 单独放在 cc 字段，不能并入 to（否则 to_json 会把抄送人重复显示成收件人）。
    // Cloudflare 对同一封信的多个信封收件人分别调用 Worker，webhook-id 取 Message-ID，
    // 第二次及后续同 Message-ID 的投递会在 webhook_event 层按重复事件去重。
    const to = Array.from(new Set([envelopeTo, ...addressesOf(parsed.to)]))
    const cc = addressesOf(parsed.cc)
    const bcc = addressesOf(parsed.bcc)
    const subject = asString(parsed.subject) ?? asString(headerMap['subject'])
    const receivedAt = asString(parsed.date) ?? asString(headerMap['date'])

    const content: InboundContent = {
      html: parsed.html || undefined,
      text: parsed.text || undefined,
      headers: headerMap,
      attachments,
    }

    const providerMessageId = messageIdFor({
      parsedMessageId: parsed.messageId ?? null,
      headers: headerMap,
      from,
      to,
      subject,
      receivedAt,
      content,
    })

    const eventId = headers['webhook-id']
    if (!eventId) {
      throw new ProviderError('缺少 webhook-id 签名头', {
        code: 'invalid_signature',
      })
    }

    return {
      eventId,
      type: 'email.received',
      kind: 'inbound',
      createdAt: receivedAt ?? undefined,
      data: {
        providerMessageId,
        from,
        to,
        cc: cc.length > 0 ? cc : undefined,
        bcc: bcc.length > 0 ? bcc : undefined,
        subject,
        receivedAt: receivedAt ?? undefined,
        attachments,
        content,
      },
    }
  },
}
