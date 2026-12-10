/**
 * 诊断载荷脱敏的回归测试。
 *
 * `unrouted_message.payload_json` / `webhook_event.payload_json` 是只写不读的排查快照，
 * 但原始序列化会把未净化 HTML、正文与附件 base64 一起落库。这里锁住脱敏后的形状。
 */
import { describe, expect, it } from 'vitest'

import {
  inboundDiagnostic,
  webhookEventDiagnostic,
} from '#/server/mail/diagnostic-payload'
import type { InboundEventData, VerifiedWebhookEvent } from '#/server/providers'

const RAW_HTML = '<script>alert(1)</script><div style="position:fixed">x</div>'
const RAW_TEXT = '正文内容'
const BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk'

function inboundData(): InboundEventData {
  return {
    providerMessageId: 'pm_1',
    from: 'a@example.com',
    to: ['b@example.com'],
    cc: ['c@example.com'],
    subject: '主题',
    receivedAt: '2026-12-10T00:00:00Z',
    attachments: [
      {
        providerAttachmentId: 'att_1',
        filename: 'a.png',
        contentType: 'image/png',
        size: 68,
        contentId: null,
        inlineBase64: BASE64,
      },
    ],
    content: {
      html: RAW_HTML,
      text: RAW_TEXT,
      headers: { subject: '主题', 'message-id': '<m1@example.com>' },
      to: ['b@example.com'],
      from: 'a@example.com',
      subject: '主题',
      receivedAt: '2026-12-10T00:00:00Z',
      attachments: [
        {
          providerAttachmentId: 'att_2',
          filename: 'b.png',
          contentType: 'image/png',
          size: 68,
          contentId: 'cid1',
          inlineBase64: BASE64,
        },
      ],
    },
  }
}

describe('inboundDiagnostic', () => {
  const out = inboundDiagnostic(inboundData())
  const json = JSON.stringify(out)

  it('不落原始 HTML 与正文', () => {
    expect(json).not.toContain('script')
    expect(json).not.toContain('position:fixed')
    expect(json).not.toContain(RAW_TEXT)
  })

  it('不落附件 base64，只留元数据', () => {
    expect(json).not.toContain(BASE64)
    expect(json).not.toContain('inlineBase64')
    expect(out.attachments?.[0]).toEqual({
      providerAttachmentId: 'att_1',
      filename: 'a.png',
      contentType: 'image/png',
      size: 68,
      contentId: null,
    })
    expect(out.content?.attachments?.[0]).toMatchObject({
      providerAttachmentId: 'att_2',
      contentId: 'cid1',
    })
  })

  it('正文只留长度', () => {
    expect(out.content?.htmlChars).toBe(RAW_HTML.length)
    expect(out.content?.textChars).toBe(RAW_TEXT.length)
  })

  it('路由与邮件头字段原样保留，排查不受影响', () => {
    expect(out.providerMessageId).toBe('pm_1')
    expect(out.from).toBe('a@example.com')
    expect(out.to).toEqual(['b@example.com'])
    expect(out.subject).toBe('主题')
    expect(out.content?.headers).toEqual({
      subject: '主题',
      'message-id': '<m1@example.com>',
    })
  })

  it('没有 content 时不补空对象', () => {
    const bare = inboundData()
    delete bare.content
    expect(inboundDiagnostic(bare).content).toBeUndefined()
  })
})

describe('webhookEventDiagnostic', () => {
  it('inbound 事件走同一套脱敏', () => {
    const event: VerifiedWebhookEvent = {
      eventId: 'e1',
      type: 'email.received',
      kind: 'inbound',
      data: inboundData(),
    }
    const json = JSON.stringify(webhookEventDiagnostic(event))
    expect(json).not.toContain('script')
    expect(json).not.toContain(BASE64)
    expect(json).toContain('pm_1')
  })

  it('status 事件原样保留（不含内容）', () => {
    const event: VerifiedWebhookEvent = {
      eventId: 'e2',
      type: 'email.delivered',
      kind: 'status',
      data: { providerMessageId: 'pm_2', status: 'delivered' },
    }
    expect(webhookEventDiagnostic(event)).toEqual(event)
  })

  it('ignored 事件只留信封与顶层字段名', () => {
    const event: VerifiedWebhookEvent = {
      eventId: 'e3',
      type: 'email.received',
      kind: 'ignored',
      createdAt: '2026-12-10T00:00:00Z',
      data: {
        html_body: RAW_HTML,
        text_body: RAW_TEXT,
        attachments: [{ data: BASE64 }],
      },
    }
    const out = webhookEventDiagnostic(event)
    const json = JSON.stringify(out)
    expect(json).not.toContain('script')
    expect(json).not.toContain(RAW_TEXT)
    expect(json).not.toContain(BASE64)
    expect(out).toEqual({
      eventId: 'e3',
      type: 'email.received',
      kind: 'ignored',
      createdAt: '2026-12-10T00:00:00Z',
      dataKeys: ['html_body', 'text_body', 'attachments'],
    })
  })

  it('ignored 的 data 不是对象时 dataKeys 为空数组', () => {
    const event: VerifiedWebhookEvent = {
      eventId: 'e4',
      type: 'unknown',
      kind: 'ignored',
      data: 'raw-string',
    }
    expect(webhookEventDiagnostic(event)).toMatchObject({ dataKeys: [] })
  })
})
