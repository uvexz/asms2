/**
 * Webhook 事件日志的共享类型与纯函数解析器。
 * 供 webhook 处理端写入、admin server fn 组装、前端列表/详情渲染三方共用；
 * 不 import 任何服务端依赖，可安全进入客户端 bundle。
 */

export type WebhookOutcome =
  | { status: 'stored'; messageId: string }
  | { status: 'unrouted'; reason: string }
  | { status: 'duplicate' }
  | { status: 'updated' | 'exists'; mailStatus: string }
  | {
      status: 'ignored'
      reason: 'message_not_found' | 'event_kind_ignored' | 'retry_exhausted'
    }

export interface WebhookAttachmentSummary {
  filename: string | null
  contentType: string | null
  size: number | null
}

export interface WebhookPayloadSummary {
  kind: 'inbound' | 'status' | 'ignored' | 'oversize' | 'unknown'
  eventType: string | null
  providerMessageId: string | null
  from: string | null
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string | null
  mailStatus: string | null
  htmlChars: number | null
  textChars: number | null
  contentLength: number | null
  attachmentCount: number
  attachments: WebhookAttachmentSummary[]
  dataKeys: string[]
}

function readString(value: unknown, max = 500): string | null {
  return typeof value === 'string' && value.length > 0
    ? value.slice(0, max)
    : null
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => readString(item, 320))
    .filter((item): item is string => Boolean(item))
    .slice(0, 20)
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function parseWebhookOutcome(raw: string | null): WebhookOutcome | null {
  if (!raw) return null
  try {
    const obj = readRecord(JSON.parse(raw))
    if (!obj) return null
    switch (obj.status) {
      case 'stored':
        return {
          status: 'stored',
          messageId: readString(obj.messageId, 100) ?? '',
        }
      case 'unrouted':
        return {
          status: 'unrouted',
          reason: readString(obj.reason, 60) ?? 'unknown',
        }
      case 'duplicate':
        return { status: 'duplicate' }
      case 'updated':
      case 'exists':
        return {
          status: obj.status,
          mailStatus: readString(obj.mailStatus) ?? '',
        }
      case 'ignored': {
        const reason = readString(obj.reason, 60)
        return {
          status: 'ignored',
          reason:
            reason === 'message_not_found' ||
            reason === 'retry_exhausted' ||
            reason === 'event_kind_ignored'
              ? reason
              : 'event_kind_ignored',
        }
      }
      default:
        return null
    }
  } catch {
    return null
  }
}

export function summarizeWebhookPayload(
  payload: Record<string, unknown> | null,
): WebhookPayloadSummary {
  const summary: WebhookPayloadSummary = {
    kind: 'unknown',
    eventType: readString(payload?.type, 120),
    providerMessageId: null,
    from: null,
    to: [],
    cc: [],
    bcc: [],
    subject: null,
    mailStatus: null,
    htmlChars: null,
    textChars: null,
    contentLength: null,
    attachmentCount: 0,
    attachments: [],
    dataKeys: [],
  }
  if (!payload) return summary

  if (payload.rejected === 'payload_too_large') {
    summary.kind = 'oversize'
    summary.contentLength = readNumber(payload.contentLength)
    return summary
  }

  if (payload.kind === 'inbound') {
    summary.kind = 'inbound'
    const data = readRecord(payload.data)
    const content = readRecord(data?.content)
    summary.providerMessageId = readString(data?.providerMessageId, 200)
    summary.from = readString(data?.from) ?? readString(content?.from)
    summary.to =
      data?.to !== undefined
        ? readStringArray(data.to)
        : readStringArray(content?.to)
    summary.cc = readStringArray(data?.cc)
    summary.bcc = readStringArray(data?.bcc)
    summary.subject =
      readString(data?.subject, 300) ?? readString(content?.subject, 300)
    summary.htmlChars = readNumber(content?.htmlChars)
    summary.textChars = readNumber(content?.textChars)

    const rawAttachments = Array.isArray(data?.attachments)
      ? data.attachments
      : Array.isArray(content?.attachments)
        ? content.attachments
        : []
    summary.attachmentCount = rawAttachments.length
    summary.attachments = rawAttachments.slice(0, 20).map((item) => {
      const rec = readRecord(item)
      return {
        filename: readString(rec?.filename, 200),
        contentType: readString(rec?.contentType, 100),
        size: readNumber(rec?.size),
      }
    })
    return summary
  }

  if (payload.kind === 'status') {
    summary.kind = 'status'
    const data = readRecord(payload.data)
    summary.providerMessageId = readString(data?.providerMessageId, 200)
    summary.mailStatus = readString(data?.status, 40)
    return summary
  }

  if (payload.kind === 'ignored') {
    summary.kind = 'ignored'
    summary.dataKeys = Array.isArray(payload.dataKeys)
      ? payload.dataKeys
          .map((key) => readString(key, 80))
          .filter((key): key is string => Boolean(key))
          .slice(0, 30)
      : []
    return summary
  }

  return summary
}

export function formatWebhookPayloadText(raw: string | null): string | null {
  if (!raw) return null
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

export function parseWebhookPayloadJson(raw: string | null): {
  summary: WebhookPayloadSummary
  payload: Record<string, unknown> | null
} {
  if (!raw) {
    return { summary: summarizeWebhookPayload(null), payload: null }
  }
  try {
    const parsed = readRecord(JSON.parse(raw))
    return { summary: summarizeWebhookPayload(parsed), payload: parsed }
  } catch {
    return { summary: summarizeWebhookPayload(null), payload: null }
  }
}
