import type {
  InboundAttachmentMeta,
  InboundContent,
  InboundEventData,
  VerifiedWebhookEvent,
} from '#/server/providers'

/**
 * 诊断载荷脱敏：`unrouted_message.payload_json` 与 `webhook_event.payload_json`。
 *
 * `unrouted_message.payload_json` 只写不读；`webhook_event.payload_json` 供管理后台
 * 「系统日志 → Webhook」详情抽屉展示排查快照。直接 `JSON.stringify` 会把三类不该落库的东西一起写进去：
 *
 *   - 服务商随事件带来的原始 HTML（未净化，AhaSend 路由事件的 `html_body`）；
 *   - 正文纯文本；
 *   - `InboundAttachmentMeta.inlineBase64` —— 类型注释明写「绝不写入数据库」，
 *     却会随 `data.attachments` 原样序列化进 payload。
 *
 * 与 `message_body` 的「原文不落库」原则保持一致：正文只留长度，附件只留元数据。
 * 这里是对外展示前的唯一净化点，新增字段时同样必须在这里裁剪。
 */

function attachmentDiagnostic(meta: InboundAttachmentMeta) {
  return {
    providerAttachmentId: meta.providerAttachmentId,
    filename: meta.filename,
    contentType: meta.contentType,
    size: meta.size,
    contentId: meta.contentId ?? null,
  }
}

function attachmentsDiagnostic(metas: InboundAttachmentMeta[] | undefined) {
  return metas?.map(attachmentDiagnostic)
}

function contentDiagnostic(content: InboundContent) {
  return {
    headers: content.headers ?? {},
    to: content.to,
    from: content.from,
    subject: content.subject,
    receivedAt: content.receivedAt,
    // 只留长度：够判断「服务商有没有给正文」，又不留内容
    htmlChars: content.html?.length ?? 0,
    textChars: content.text?.length ?? 0,
    attachments: attachmentsDiagnostic(content.attachments),
  }
}

/** 入站事件数据的诊断快照：路由字段原样保留，正文与附件内容换成元数据 */
export function inboundDiagnostic(data: InboundEventData) {
  return {
    providerMessageId: data.providerMessageId,
    from: data.from,
    to: data.to,
    cc: data.cc,
    bcc: data.bcc,
    subject: data.subject,
    receivedAt: data.receivedAt,
    attachments: attachmentsDiagnostic(data.attachments),
    content: data.content ? contentDiagnostic(data.content) : undefined,
  }
}

/** Webhook 事件的诊断快照 */
export function webhookEventDiagnostic(event: VerifiedWebhookEvent): unknown {
  if (event.kind === 'inbound') {
    return { ...event, data: inboundDiagnostic(event.data) }
  }
  // status 事件只有 providerMessageId + status，没有内容
  if (event.kind === 'status') return event

  // ignored 的 data 是服务商原始载荷，结构未知、可能带 html_body / base64，
  // 没有可靠的字段级脱敏办法；只留信封与顶层字段名，够判断「为什么被忽略」。
  return {
    eventId: event.eventId,
    type: event.type,
    kind: event.kind,
    createdAt: event.createdAt,
    dataKeys:
      event.data && typeof event.data === 'object' && !Array.isArray(event.data)
        ? Object.keys(event.data)
        : [],
  }
}
