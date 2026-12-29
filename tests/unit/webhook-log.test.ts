import { describe, expect, it } from 'vitest'

import {
  formatWebhookPayloadText,
  parseWebhookOutcome,
  parseWebhookPayloadJson,
} from '#/lib/webhook-log'

describe('webhook 日志解析器', () => {
  it('解析合法 outcome，拒绝损坏 JSON 与未知状态', () => {
    expect(parseWebhookOutcome('{"status":"stored","messageId":"m1"}')).toEqual(
      {
        status: 'stored',
        messageId: 'm1',
      },
    )
    expect(
      parseWebhookOutcome('{"status":"unrouted","reason":"expired"}'),
    ).toEqual({ status: 'unrouted', reason: 'expired' })
    expect(parseWebhookOutcome('{"status":"unknown_thing"}')).toBeNull()
    expect(parseWebhookOutcome('{bad json')).toBeNull()
    expect(parseWebhookOutcome(null)).toBeNull()
  })

  it('从脱敏快照提取入站摘要，不返回正文内容', () => {
    const { summary, payload } = parseWebhookPayloadJson(
      JSON.stringify({
        eventId: 'e1',
        type: 'email.received',
        kind: 'inbound',
        data: {
          providerMessageId: 'pm1',
          from: 'a@b.com',
          to: ['x@t.com', 'y@t.com'],
          subject: 'hi',
          attachments: [
            {
              filename: 'a.pdf',
              contentType: 'application/pdf',
              size: 1024,
              inlineBase64: 'SECRET',
            },
          ],
          content: {
            htmlChars: 120,
            textChars: 60,
            attachments: [{ filename: 'a.pdf' }],
          },
        },
      }),
    )
    expect(summary.kind).toBe('inbound')
    expect(summary.from).toBe('a@b.com')
    expect(summary.to).toEqual(['x@t.com', 'y@t.com'])
    expect(summary.htmlChars).toBe(120)
    expect(summary.attachmentCount).toBe(1)
    expect(summary.attachments[0]).toEqual({
      filename: 'a.pdf',
      contentType: 'application/pdf',
      size: 1024,
    })
    expect(payload).not.toBeNull()
  })

  it('识别 status / ignored / oversize 快照', () => {
    expect(
      parseWebhookPayloadJson(
        JSON.stringify({
          kind: 'status',
          type: 'email.bounced',
          data: { providerMessageId: 'p1', status: 'bounced' },
        }),
      ).summary,
    ).toMatchObject({
      kind: 'status',
      providerMessageId: 'p1',
      mailStatus: 'bounced',
    })

    expect(
      parseWebhookPayloadJson(
        JSON.stringify({
          kind: 'ignored',
          type: 'email.opened',
          dataKeys: ['email_id'],
        }),
      ).summary,
    ).toMatchObject({ kind: 'ignored', dataKeys: ['email_id'] })

    expect(
      parseWebhookPayloadJson(
        JSON.stringify({
          rejected: 'payload_too_large',
          contentLength: 6_000_000,
        }),
      ).summary,
    ).toMatchObject({ kind: 'oversize', contentLength: 6_000_000 })
  })

  it('格式化快照 JSON 文本，脏数据原样回退', () => {
    expect(formatWebhookPayloadText('{"a":1}')).toBe('{\n  "a": 1\n}')
    expect(formatWebhookPayloadText('{oops')).toBe('{oops')
    expect(formatWebhookPayloadText(null)).toBeNull()
  })
})
