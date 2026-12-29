import { createHmac } from 'node:crypto'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { getProvider, ProviderError } from '#/server/providers'
import type { ProviderRuntimeConfig } from '#/server/providers'
import { pushVpsConfig, vpsProvider } from '#/server/providers/vps'
import { isValidMailHostname } from '#/server/mail/address'

const SECRET = 'vps-webhook-secret-test'

function runtime(
  overrides: Partial<ProviderRuntimeConfig> = {},
): ProviderRuntimeConfig {
  return {
    apiKey: 'agent-api-token-123',
    apiBaseUrl: 'https://mail-api.example.com',
    webhookSecret: SECRET,
    ...overrides,
  }
}

function signedHeaders(
  id: string,
  body: string,
  secret = SECRET,
  timestamp = String(Math.floor(Date.now() / 1000)),
): Record<string, string> {
  const signature =
    'v1,' +
    createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(`${id}.${timestamp}.${body}`)
      .digest('base64')
  return {
    'webhook-id': id,
    'webhook-timestamp': timestamp,
    'webhook-signature': signature,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('VPS 自建（Go Agent）适配器', () => {
  it('注册为支持收发、域名 API 与 Webhook 的服务商', () => {
    const provider = getProvider('vps')
    expect(provider.kind).toBe('vps')
    expect(provider.capabilities).toEqual({
      send: true,
      receive: true,
      domainApi: true,
      webhook: true,
    })
    expect(provider.requiresApiKey).not.toBe(false)
  })

  it('send 调用 Go /v1/send 并透传幂等键与附件字段', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ id: 'vps_01', status: 'queued' }, { status: 202 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await vpsProvider.send(
      {
        from: { address: 'alice@example.com' },
        to: [{ address: 'bob@target.test' }],
        subject: 'Hi',
        text: 'hello',
        attachments: [
          { filename: 'a.txt', content: 'aGk=', contentType: 'text/plain' },
        ],
        idempotencyKey: 'idem-001',
      },
      runtime(),
    )
    expect(result).toEqual({ providerMessageId: 'vps_01', status: 'queued' })

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe('https://mail-api.example.com/v1/send')
    expect(init.redirect).toBe('error')
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer agent-api-token-123',
    })
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    expect(body.idempotencyKey).toBe('idem-001')
    expect(body.attachments).toEqual([
      { filename: 'a.txt', content: 'aGk=', contentType: 'text/plain' },
    ])
  })

  it('send 把 Go 返回的 400 转成不可重试 ProviderError 并透出原因', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'send_rejected', message: '域名未创建 DKIM 密钥' } },
          { status: 400 },
        ),
      ),
    )
    await expect(
      vpsProvider.send(
        {
          from: { address: 'a@example.com' },
          to: [{ address: 'b@x.test' }],
          subject: 's',
          idempotencyKey: 'k',
        },
        runtime(),
      ),
    ).rejects.toMatchObject({
      name: 'ProviderError',
      message: '域名未创建 DKIM 密钥',
      retryable: false,
    })
  })

  it('域名接口映射 createDomain / getDomain / verifyDomain / listDomains', async () => {
    const recordPayload = {
      id: 'example.com',
      hostname: 'example.com',
      status: 'verified',
      records: [
        {
          record: 'MX',
          name: 'example.com',
          type: 'MX',
          value: 'mail.example.com',
          priority: 10,
          status: 'verified',
        },
      ],
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(recordPayload))
      .mockResolvedValueOnce(Response.json(recordPayload))
      .mockResolvedValueOnce(Response.json(recordPayload))
      .mockResolvedValueOnce(
        Response.json({
          domains: [
            { id: 'example.com', hostname: 'example.com', status: 'verified' },
          ],
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    if (!vpsProvider.createDomain || !vpsProvider.verifyDomain) {
      throw new Error('vps provider must implement domain API')
    }
    const created = await vpsProvider.createDomain('example.com', runtime())
    expect(created.providerDomainId).toBe('example.com')
    expect(created.records[0]).toMatchObject({
      type: 'MX',
      value: 'mail.example.com',
      priority: 10,
    })

    await vpsProvider.verifyDomain('example.com', runtime())
    const [verifyUrl, verifyInit] = fetchMock.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ]
    expect(verifyUrl).toBe(
      'https://mail-api.example.com/v1/domains/example.com/verify',
    )
    expect(verifyInit.method).toBe('POST')

    const detail = await vpsProvider.getDomain?.('example.com', runtime())
    expect(detail?.status).toBe('verified')

    const list = await vpsProvider.listDomains?.(runtime())
    expect(list).toEqual([
      {
        providerDomainId: 'example.com',
        hostname: 'example.com',
        status: 'verified',
      },
    ])
  })

  it('pushVpsConfig 通过 PUT 推送配置与密钥', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        ok: true,
        webhookUrl: 'https://app.example.com/api/webhooks/vps/ep',
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await pushVpsConfig(runtime(), {
      version: 1,
      webhookUrl: 'https://app.example.com/api/webhooks/vps/ep',
      webhookSecret: SECRET,
      publicHostname: 'mail.example.com',
      domains: ['example.com'],
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe('https://mail-api.example.com/v1/config')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(String(init.body))).toMatchObject({
      publicHostname: 'mail.example.com',
      webhookSecret: SECRET,
    })
  })

  it('验签并解析 Go 推送的入站邮件（多信封收件人 + 附件 + 原始 MIME）', async () => {
    const raw = [
      'From: Alice <alice@outside.test>',
      'To: first@example.com',
      'Cc: cc@example.com',
      'Subject: Inbound via VPS',
      'Message-ID: <vps-msg-1@outside.test>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b1"',
      '',
      '--b1',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'hello from vps',
      '--b1',
      'Content-Type: text/plain; name="note.txt"',
      'Content-Disposition: attachment; filename="note.txt"',
      'Content-Transfer-Encoding: base64',
      '',
      'aGVsbG8=',
      '--b1--',
      '',
    ].join('\r\n')

    const body = JSON.stringify({
      version: 1,
      type: 'inbound',
      from: 'bounce-sender@outside.test',
      to: ['second@example.com', 'first@example.com'],
      raw: Buffer.from(raw).toString('base64'),
      receivedAt: '2026-12-28T00:00:00Z',
    })

    const event = await vpsProvider.verifyWebhook(
      body,
      signedHeaders('evt_in_1', body),
      runtime(),
    )
    if (Array.isArray(event) || event.kind !== 'inbound') {
      throw new Error('expected inbound event')
    }
    expect(event.eventId).toBe('evt_in_1')
    expect(event.data.providerMessageId).toMatch(/^vps_[0-9a-f]{40}$/)
    // 信封收件人在前并去重，MIME To 不重复混入
    expect(event.data.to).toEqual(['second@example.com', 'first@example.com'])
    expect(event.data.cc).toEqual(['cc@example.com'])
    expect(event.data.subject).toBe('Inbound via VPS')
    expect(event.data.content?.text).toContain('hello from vps')
    expect(event.data.content?.attachments?.[0]).toMatchObject({
      providerAttachmentId: 'vps_att_0',
      filename: 'note.txt',
      inlineBase64: 'aGVsbG8=',
    })
  })

  it('providerMessageId：跨收件人或不同正文复用同 Message-ID 不碰撞，同一封重试幂等稳定', async () => {
    const baseRaw = (bodyText: string) =>
      [
        'From: Alice <alice@outside.test>',
        'To: list@example.com',
        'Subject: Shared message id',
        'Message-ID: <shared-id@outside.test>',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        '',
        bodyText,
      ].join('\r\n')

    const getId = async (params: {
      to: string[]
      raw: string
      eventId: string
    }): Promise<string> => {
      const body = JSON.stringify({
        version: 1,
        type: 'inbound',
        from: 'alice@outside.test',
        to: params.to,
        raw: Buffer.from(params.raw).toString('base64'),
        receivedAt: '2026-12-29T00:00:00Z',
      })
      const event = await vpsProvider.verifyWebhook(
        body,
        signedHeaders(params.eventId, body),
        runtime(),
      )
      if (Array.isArray(event) || event.kind !== 'inbound') {
        throw new Error('expected inbound event')
      }
      return event.data.providerMessageId
    }

    const raw = baseRaw('hello')
    // 1. 同 Message-ID 分别投递给不同信封收件人 → 必须生成不同去重键，不能互相吞信
    const idAlice = await getId({
      to: ['alice@example.com'],
      raw,
      eventId: 'evt_spool_a',
    })
    const idBob = await getId({
      to: ['bob@example.com'],
      raw,
      eventId: 'evt_spool_b',
    })
    expect(idAlice).not.toBe(idBob)

    // 2. 同一封邮件（正文与信封收件人集合一致）不同 spool 任务 / 重投 → 同一去重键，幂等防重
    const idRetryReordered = await getId({
      to: ['bob@example.com'],
      raw,
      eventId: 'evt_spool_b_retry',
    })
    expect(idRetryReordered).toBe(idBob)

    const multiTo1 = await getId({
      to: ['a@example.com', 'b@example.com'],
      raw,
      eventId: 'evt_multi_1',
    })
    const multiTo2 = await getId({
      to: ['b@example.com', 'a@example.com'],
      raw,
      eventId: 'evt_multi_2',
    })
    expect(multiTo1).toBe(multiTo2)

    // 3. 同信封收件人 + 同 Message-ID 但正文不同 → 不同投递，不能撞键丢信
    const idDifferentBody = await getId({
      to: ['alice@example.com'],
      raw: baseRaw('different body content'),
      eventId: 'evt_spool_c',
    })
    expect(idDifferentBody).not.toBe(idAlice)
  })

  it('支持投递状态事件（delivered / bounced）', async () => {
    const body = JSON.stringify({
      version: 1,
      type: 'status',
      providerMessageId: 'vps_out_9',
      status: 'delivered',
    })
    const event = await vpsProvider.verifyWebhook(
      body,
      signedHeaders('evt_st_1', body),
      runtime(),
    )
    if (Array.isArray(event)) throw new Error('unexpected array')
    expect(event).toMatchObject({
      kind: 'status',
      eventId: 'evt_st_1',
      data: { providerMessageId: 'vps_out_9', status: 'delivered' },
    })
  })

  it('与 Go SignStandardWebhook 共享的固定 HMAC 测试向量可以直接通过验签', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1700000000 * 1000)
    const body =
      '{"version":1,"type":"status","providerMessageId":"vps_abc123","status":"bounced"}'
    const headers = {
      'webhook-id': 'evt_fixed123',
      'webhook-timestamp': '1700000000',
      'webhook-signature': 'v1,oTHK5Uv4NE2nn7RoUlvVXKllDUmigZJs8ztK+1hi/os=',
    }
    const event = await vpsProvider.verifyWebhook(body, headers, {
      apiKey: '',
      webhookSecret: 'shared-webhook-secret',
    })
    if (Array.isArray(event)) throw new Error('unexpected array')
    expect(event.kind).toBe('status')
  })

  it('签名错误或超出 ±5 分钟时间窗时抛 invalid_signature', async () => {
    const body = JSON.stringify({
      version: 1,
      type: 'status',
      providerMessageId: 'vps_out_9',
      status: 'bounced',
    })
    await expect(
      vpsProvider.verifyWebhook(
        body,
        signedHeaders('evt_bad', body, 'wrong-secret'),
        runtime(),
      ),
    ).rejects.toBeInstanceOf(ProviderError)
    await expect(
      vpsProvider.verifyWebhook(
        body,
        signedHeaders('evt_bad', body, 'wrong-secret'),
        runtime(),
      ),
    ).rejects.toMatchObject({ code: 'invalid_signature' })

    const staleTs = String(Math.floor(Date.now() / 1000) - 3600)
    await expect(
      vpsProvider.verifyWebhook(
        body,
        signedHeaders('evt_stale', body, SECRET, staleTs),
        runtime(),
      ),
    ).rejects.toMatchObject({ code: 'invalid_signature' })
  })
})

describe('VPS 域名生命周期联动与域名格式校验', () => {
  it('deleteDomain 调用 DELETE 接口，404 视为幂等成功', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: 'domain_not_found', message: '域名不存在' } },
          { status: 404 },
        ),
      )
    vi.stubGlobal('fetch', fetchMock)

    await vpsProvider.deleteDomain?.('example.com', runtime())
    await vpsProvider.deleteDomain?.('example.com', runtime())

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe('https://mail-api.example.com/v1/domains/example.com')
    expect(init.method).toBe('DELETE')
  })

  it('setDomainEnabled 通过 PATCH 传递 disabled 标志并忽略不存在的域名', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ id: 'example.com', disabled: true }),
      )
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({}, { status: 404 }))
    vi.stubGlobal('fetch', fetchMock)

    await vpsProvider.setDomainEnabled?.('example.com', false, runtime())
    const [url1, init1] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url1).toBe('https://mail-api.example.com/v1/domains/example.com')
    expect(init1.method).toBe('PATCH')
    expect(JSON.parse(String(init1.body))).toEqual({ disabled: true })

    await vpsProvider.setDomainEnabled?.('example.com', true, runtime())
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: 'PATCH' })
    // 404 不抛出
    await vpsProvider.setDomainEnabled?.(
      'missing.example.com',
      false,
      runtime(),
    )
  })

  it('isValidMailHostname 与 Go ValidHostname 规则一致', () => {
    for (const ok of [
      'example.com',
      'mail.example.com',
      'a-b.c-d.com',
      'example.xn--fiqs8s',
    ]) {
      expect(isValidMailHostname(ok)).toBe(true)
    }
    for (const bad of [
      'a..b.com',
      '-a.com',
      'a.-b.com',
      'example',
      'a.123',
      'a_b.example.com',
    ]) {
      expect(isValidMailHostname(bad)).toBe(false)
    }
  })
})
