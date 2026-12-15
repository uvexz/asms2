import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { cloudflareProvider } from '#/server/providers/cloudflare'
import {
  buildCloudflareWorkerCode,
  CLOUDFLARE_WORKER_MAX_RAW_BYTES,
  CLOUDFLARE_WORKER_SECRET_ENV,
} from '#/server/providers/cloudflare-worker'
import { getProvider } from '#/server/providers'
import type { ProviderRuntimeConfig } from '#/server/providers'

const SECRET = 'asms-test-secret'
const runtime: ProviderRuntimeConfig = {
  apiKey: '',
  webhookSecret: SECRET,
}

const rawEmail = [
  'From: Alice <alice@example.com>',
  'To: "Inbox" <inbox@t.local>',
  'Cc: other@t.local',
  'Subject: Hello Worker',
  'Date: Tue, 15 Dec 2026 10:00:00 +0000',
  'Message-ID: <msg-1@example.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="b1"',
  '',
  '--b1',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'hello body',
  '--b1',
  'Content-Type: text/html; charset=utf-8',
  '',
  '<p>hello html</p>',
  '--b1',
  'Content-Type: application/octet-stream; name="a.txt"',
  'Content-Disposition: attachment; filename="a.txt"',
  'Content-Transfer-Encoding: base64',
  '',
  'aGVsbG8=',
  '--b1--',
  '',
].join('\r\n')

function bodyFor(raw = rawEmail, to = 'inbox@t.local'): string {
  return JSON.stringify({
    version: 1,
    from: 'alice@example.com',
    to,
    raw: Buffer.from(raw).toString('base64'),
  })
}

function headersFor(
  id: string,
  raw: string,
  secret = SECRET,
  timestamp = String(Math.floor(Date.now() / 1000)),
): Record<string, string> {
  const signature =
    'v1,' +
    createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(`${id}.${timestamp}.${raw}`)
      .digest('base64')
  return {
    'webhook-id': id,
    'webhook-timestamp': timestamp,
    'webhook-signature': signature,
  }
}

async function verify(body: string, headers: Record<string, string>) {
  const event = await cloudflareProvider.verifyWebhook(body, headers, runtime)
  if (Array.isArray(event)) throw new Error('expected a single event')
  return event
}

describe('Cloudflare Email Routing 适配器', () => {
  it('注册为仅收件服务商，且不需要 API Key', () => {
    const provider = getProvider('cloudflare')
    expect(provider.capabilities).toEqual({
      send: false,
      receive: true,
      domainApi: false,
      webhook: true,
    })
    expect(provider.requiresApiKey).toBe(false)
  })

  it('验签并解析 Worker 推送的原始邮件', async () => {
    const body = bodyFor()
    const headers = headersFor('<msg-1@example.com>', body)
    const event = await verify(body, headers)

    expect(event).toMatchObject({
      kind: 'inbound',
      type: 'email.received',
      eventId: '<msg-1@example.com>',
    })
    if (event.kind !== 'inbound') throw new Error('expected inbound event')
    expect(event.data.providerMessageId).toContain('msg-1@example.com')
    expect(event.data.from).toBe('Alice <alice@example.com>')
    expect(event.data.to).toEqual(['inbox@t.local', 'other@t.local'])
    expect(event.data.cc).toEqual(['other@t.local'])
    expect(event.data.subject).toBe('Hello Worker')
    expect(event.data.content).toMatchObject({
      text: expect.stringContaining('hello body'),
      html: expect.stringContaining('hello html'),
    })
    expect(event.data.content?.headers?.['message-id']).toContain(
      'msg-1@example.com',
    )
    expect(event.data.attachments).toEqual([
      {
        providerAttachmentId: 'cf_att_0',
        filename: 'a.txt',
        contentType: 'application/octet-stream',
        size: 5,
        contentId: null,
        inlineBase64: 'aGVsbG8=',
      },
    ])
  })

  it('签名不匹配或缺少签名头时拒绝', async () => {
    const body = bodyFor()
    await expect(
      cloudflareProvider.verifyWebhook(
        body,
        headersFor('<msg-1@example.com>', body, 'other-secret'),
        runtime,
      ),
    ).rejects.toMatchObject({ code: 'invalid_signature' })
    await expect(
      cloudflareProvider.verifyWebhook(body, {}, runtime),
    ).rejects.toMatchObject({ code: 'invalid_signature' })
  })

  it('缺少 Message-ID 时用稳定字段生成 providerMessageId', async () => {
    const withoutId = rawEmail.replace(
      'Message-ID: <msg-1@example.com>\r\n',
      '',
    )
    const body = bodyFor(withoutId)
    const first = await verify(body, headersFor('event-a', body))
    const second = await verify(body, headersFor('event-b', body))
    if (first.kind !== 'inbound' || second.kind !== 'inbound') {
      throw new Error('expected inbound events')
    }
    expect(first.data.providerMessageId).toMatch(/^cf_[0-9a-f]{40}$/)
    expect(first.data.providerMessageId).toBe(second.data.providerMessageId)
  })

  it('载荷版本或 base64 不合法时返回 invalid_payload', async () => {
    const wrongVersion = JSON.stringify({
      version: 2,
      from: 'alice@example.com',
      to: 'inbox@t.local',
      raw: Buffer.from(rawEmail).toString('base64'),
    })
    await expect(
      cloudflareProvider.verifyWebhook(
        wrongVersion,
        headersFor('event-1', wrongVersion),
        runtime,
      ),
    ).rejects.toMatchObject({ code: 'invalid_payload' })

    const badRaw = JSON.stringify({
      version: 1,
      from: 'alice@example.com',
      to: 'inbox@t.local',
      raw: 'not base64!',
    })
    await expect(
      cloudflareProvider.verifyWebhook(
        badRaw,
        headersFor('event-2', badRaw),
        runtime,
      ),
    ).rejects.toMatchObject({ code: 'invalid_payload' })
  })
})

describe('Cloudflare Worker 代码生成', () => {
  const url = 'https://asms.example.com/api/webhooks/cloudflare/ep_test'
  const code = buildCloudflareWorkerCode(url)

  it('内嵌回调地址与环境变量名，不包含任何密钥', () => {
    expect(code).toContain(url)
    expect(code).toContain(CLOUDFLARE_WORKER_SECRET_ENV)
    expect(code).toContain('webhook-signature')
    expect(code).toContain('ASMS_WEBHOOK_URL')
    expect(code).not.toContain('postal-mime')
    expect(code).not.toContain('mimetext')
  })

  it('超限时拒收，且大小上限与本站请求体预算一致', () => {
    expect(code).toContain(String(CLOUDFLARE_WORKER_MAX_RAW_BYTES))
    expect(code).toContain('message.setReject')
  })
})
