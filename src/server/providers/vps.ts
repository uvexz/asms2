import { createHash } from 'node:crypto'

import PostalMime from 'postal-mime'

import { formatAddress } from '#/lib/email-address'

import { asRecord, asString } from './email-event'
import { requestJson } from './http'
import { verifyStandardSignature } from './signature'
import { ProviderError } from './types'
import type {
  DnsRecord,
  InboundAttachmentMeta,
  InboundContent,
  MailProvider,
  MessageStatus,
  OutboundMessage,
  ProviderDomainSummary,
  ProviderRuntimeConfig,
  SendResult,
  VerifiedWebhookEvent,
} from './types'

/**
 * VPS 自建邮件网关（Go Agent，仓库 agent/ 目录）。
 *
 * - 主程序 -> Go：`apiBaseUrl` 是 Go 的 HTTPS API 地址，`apiKey` 是调用 Go API 的 Bearer Token。
 * - Go -> 主程序：Go 主动把入站原始 MIME 与投递状态 POST 到本站 Webhook 端点，
 *   使用 Standard Webhooks 签名头（`webhook-id` / `webhook-timestamp` / `webhook-signature`），
 *   HMAC 密钥为端点的 `webhookSecret`（由「部署与同步」推送给 Go 并保存在 VPS）。
 * - 域名：Go 为每个域名生成 DKIM 密钥对并给出 MX/SPF/DKIM/DMARC 记录，验证时由 Go 查 DNS。
 */
const PAYLOAD_VERSION = 1

function baseUrl(config: ProviderRuntimeConfig): string {
  const raw = config.apiBaseUrl?.trim()
  if (!raw) {
    throw new ProviderError(
      'VPS 服务商必须填写 API Base URL（Go Agent 地址）',
      {
        code: 'base_url_missing',
      },
    )
  }
  return raw.replace(/\/+$/, '')
}

function request<T>(
  config: ProviderRuntimeConfig,
  path: string,
  init: { method?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  return requestJson<T>({
    url: `${baseUrl(config)}${path}`,
    method: init.method ?? 'GET',
    body: init.body,
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'User-Agent': 'asms2/1.0',
    },
    label: 'VPS Agent',
    timeoutMs: init.timeoutMs ?? 20_000,
    // 管理 API 不应跳转：拒绝 3xx 重定向，避免跨 origin 跳转泄露 Bearer Token 或被引向内网探测点
    redirect: 'error',
    parseError: (status, payload) => {
      const error = asRecord(asRecord(payload).error)
      return {
        message: asString(error.message) ?? `VPS Agent 返回 HTTP ${status}`,
        code: asString(error.code) ?? `http_${status}`,
      }
    },
  })
}

export interface VpsConfigPushPayload {
  version: 1
  webhookUrl: string
  webhookSecret: string
  publicHostname: string
  domains: string[]
}

/** 把回调地址、Webhook 签名密钥、VPS 主机名和域名白名单推送给 Go Agent */
export async function pushVpsConfig(
  config: ProviderRuntimeConfig,
  payload: VpsConfigPushPayload,
): Promise<{
  webhookUrl?: string
  publicHostname?: string
  domains?: string[]
}> {
  return request(config, '/v1/config', {
    method: 'PUT',
    body: payload,
    timeoutMs: 20_000,
  })
}

function mapDomainStatus(status: unknown): string {
  if (status === 'verified') return 'verified'
  if (status === 'failed') return 'failed'
  return 'pending'
}

function optStr(value: unknown): string | undefined {
  return asString(value) ?? undefined
}

function mapRecords(value: unknown): DnsRecord[] {
  if (!Array.isArray(value)) return []
  const out: DnsRecord[] = []
  for (const item of value) {
    const r = asRecord(item)
    const name = optStr(r.name)
    const type = optStr(r.type)
    const recordValue = optStr(r.value)
    if (!name || !type || !recordValue) continue
    const recordLabel = optStr(r.record)
    const ttl = optStr(r.ttl)
    const status = optStr(r.status)
    out.push({
      ...(recordLabel ? { record: recordLabel } : {}),
      name,
      type,
      value: recordValue,
      ...(ttl ? { ttl } : {}),
      ...(typeof r.priority === 'number' ? { priority: r.priority } : {}),
      ...(status ? { status } : {}),
    })
  }
  return out
}

function mapDomainDetail(raw: unknown): {
  providerDomainId: string
  hostname: string
  status: string
  records: DnsRecord[]
} {
  const r = asRecord(raw)
  const hostname = asString(r.hostname) ?? asString(r.name) ?? ''
  const id = asString(r.id) ?? hostname
  return {
    providerDomainId: id,
    hostname,
    status: mapDomainStatus(r.status),
    records: mapRecords(r.records),
  }
}

function base64Of(value: ArrayBuffer | Uint8Array | string): {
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

function bareAddresses(
  values: { address?: string; name?: string; group?: unknown[] }[] | undefined,
): string[] {
  return (values ?? [])
    .map((item) =>
      typeof item.address === 'string' ? item.address.trim() : '',
    )
    .filter(Boolean)
}

export const vpsProvider: MailProvider = {
  kind: 'vps',
  capabilities: {
    send: true,
    receive: true,
    domainApi: true,
    webhook: true,
  },

  async send(
    message: OutboundMessage,
    config: ProviderRuntimeConfig,
  ): Promise<SendResult> {
    const data = await request<{ id?: string; status?: string }>(
      config,
      '/v1/send',
      { method: 'POST', body: message, timeoutMs: 20_000 },
    )
    if (!data.id) {
      throw new ProviderError('VPS Agent 未返回邮件 ID', {
        code: 'invalid_response',
      })
    }
    return {
      providerMessageId: data.id,
      status: data.status === 'sent' ? 'sent' : 'queued',
    }
  },

  async getInbound(): Promise<InboundContent> {
    // 入站原始 MIME 随 Webhook 一次性推送并解析，Go 侧不提供回查接口
    throw new ProviderError('VPS 入站正文随 Webhook 请求提供', {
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
      keys: [Buffer.from(config.webhookSecret, 'utf8')],
      label: 'VPS Agent',
    })

    let parsedPayload: unknown
    try {
      parsedPayload = JSON.parse(rawBody)
    } catch {
      throw new ProviderError('VPS Webhook 载荷不是合法 JSON', {
        code: 'invalid_payload',
      })
    }
    if (
      !parsedPayload ||
      typeof parsedPayload !== 'object' ||
      Array.isArray(parsedPayload)
    ) {
      throw new ProviderError('VPS Webhook 载荷格式不正确', {
        code: 'invalid_payload',
      })
    }

    const payload = parsedPayload as Record<string, unknown>
    if (payload.version !== PAYLOAD_VERSION) {
      throw new ProviderError('VPS Webhook 载荷版本不受支持', {
        code: 'invalid_payload',
      })
    }

    const eventId = headers['webhook-id']
    if (!eventId) {
      throw new ProviderError('缺少 webhook-id 签名头', {
        code: 'invalid_signature',
      })
    }

    if (payload.type === 'status') {
      const providerMessageId = asString(payload.providerMessageId)
      const rawStatus = asString(payload.status)
      const allowed: MessageStatus[] = [
        'sent',
        'delivered',
        'bounced',
        'failed',
      ]
      if (
        !providerMessageId ||
        !rawStatus ||
        !allowed.includes(rawStatus as MessageStatus)
      ) {
        throw new ProviderError('VPS 状态事件字段不完整', {
          code: 'invalid_payload',
        })
      }
      return {
        eventId,
        type: 'email.status',
        kind: 'status',
        data: {
          providerMessageId,
          status: rawStatus as MessageStatus,
        },
      }
    }

    if (payload.type !== 'inbound') {
      throw new ProviderError('VPS Webhook 事件类型不受支持', {
        code: 'invalid_payload',
      })
    }

    const envelopeFrom = asString(payload.from) ?? ''
    const envelopeTo = Array.isArray(payload.to)
      ? payload.to
          .filter(
            (item): item is string =>
              typeof item === 'string' && Boolean(item.trim()),
          )
          .map((item) => item.trim())
      : []
    const rawBase64 = asString(payload.raw)
    if (!rawBase64 || envelopeTo.length === 0) {
      throw new ProviderError('VPS 入站载荷缺少 to / raw', {
        code: 'invalid_payload',
      })
    }
    if (
      rawBase64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(rawBase64)
    ) {
      throw new ProviderError('VPS 入站原始邮件编码不合法', {
        code: 'invalid_payload',
      })
    }

    const rawBuffer = Buffer.from(rawBase64, 'base64')
    let parsed: Awaited<ReturnType<typeof PostalMime.parse>>
    try {
      parsed = await PostalMime.parse(new Uint8Array(rawBuffer), {
        attachmentEncoding: 'arraybuffer',
      })
    } catch {
      throw new ProviderError('VPS 入站原始邮件解析失败', {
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
          providerAttachmentId: `vps_att_${index}`,
          filename: attachment.filename?.trim() || 'attachment',
          contentType: attachment.mimeType || 'application/octet-stream',
          size,
          contentId: attachment.contentId ?? null,
          inlineBase64: base64,
        }
      },
    )

    const from = mailboxAddress(parsed.from) ?? envelopeFrom
    const to = Array.from(new Set([...envelopeTo, ...bareAddresses(parsed.to)]))
    const cc = bareAddresses(parsed.cc)
    const bcc = bareAddresses(parsed.bcc)
    const subject =
      asString(parsed.subject) ?? asString(headerMap['subject']) ?? null
    const receivedAt =
      asString(payload.receivedAt) ??
      asString(parsed.date) ??
      asString(headerMap['date'])

    const content: InboundContent = {
      html: parsed.html || undefined,
      text: parsed.text || undefined,
      headers: headerMap,
      attachments,
    }

    // 去重键不能只用 MIME Message-ID：不同 SMTP 会话分别投递给 alice 与 bob 的同一封邮件 Message-ID 相同，
    // 伪造/重发同一 Message-ID 但正文不同的邮件也会撞 message_provider_uidx 被当成重复丢弃。
    // 改为对「信封 From + 排序去重后的信封收件人 + 原始 MIME 字节」取哈希：
    // - 同一 spool 重投或发件 MTA 未收到 250 后的原样重发：字节与信封收件人完全一致 → 同一哈希，幂等去重；
    // - 信封收件人集合或正文任一不同：就是不同投递，哈希不同，绝不互相覆盖或误判重复。
    const canonicalRecipients = Array.from(
      new Set(envelopeTo.map((item) => item.toLowerCase())),
    ).sort()
    const providerMessageId = `vps_${createHash('sha256')
      .update(envelopeFrom.toLowerCase())
      .update('\0')
      .update(canonicalRecipients.join('\0'))
      .update('\0')
      .update(rawBuffer)
      .digest('hex')
      .slice(0, 40)}`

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

  async listDomains(
    config: ProviderRuntimeConfig,
  ): Promise<ProviderDomainSummary[]> {
    const data = await request<{ domains?: unknown[] }>(config, '/v1/domains')
    return (data.domains ?? []).map((item) => {
      const mapped = mapDomainDetail(item)
      return {
        providerDomainId: mapped.providerDomainId,
        hostname: mapped.hostname,
        status: mapped.status,
      }
    })
  },

  async createDomain(hostname: string, config: ProviderRuntimeConfig) {
    const data = await request<unknown>(config, '/v1/domains', {
      method: 'POST',
      body: { hostname },
    })
    const mapped = mapDomainDetail(data)
    return {
      providerDomainId: mapped.providerDomainId,
      status: mapped.status,
      records: mapped.records,
    }
  },

  async getDomain(providerDomainId: string, config: ProviderRuntimeConfig) {
    const data = await request<unknown>(
      config,
      `/v1/domains/${encodeURIComponent(providerDomainId)}`,
    )
    const mapped = mapDomainDetail(data)
    return { status: mapped.status, records: mapped.records }
  },

  async verifyDomain(providerDomainId: string, config: ProviderRuntimeConfig) {
    await request(
      config,
      `/v1/domains/${encodeURIComponent(providerDomainId)}/verify`,
      { method: 'POST', timeoutMs: 25_000 },
    )
  },

  async deleteDomain(providerDomainId: string, config: ProviderRuntimeConfig) {
    try {
      await request(
        config,
        `/v1/domains/${encodeURIComponent(providerDomainId)}`,
        { method: 'DELETE' },
      )
    } catch (error) {
      // 网关侧已不存在视为删除成功，保持接口幂等
      if (error instanceof ProviderError && error.httpStatus === 404) return
      throw error
    }
  },

  async setDomainEnabled(
    providerDomainId: string,
    enabled: boolean,
    config: ProviderRuntimeConfig,
  ) {
    try {
      await request(
        config,
        `/v1/domains/${encodeURIComponent(providerDomainId)}`,
        {
          method: 'PATCH',
          body: { disabled: !enabled },
        },
      )
    } catch (error) {
      // 域名在 Agent 侧不存在时无需改动白名单（对停用/启用均为幂等收敛）
      if (error instanceof ProviderError && error.httpStatus === 404) return
      throw error
    }
  },
}
