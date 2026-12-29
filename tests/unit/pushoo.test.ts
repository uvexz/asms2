import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  isBlockedHost,
  normalizePushChannelToken,
  parsePushChannelId,
} from '#/server/push/catalog'
import { renderInboundPush, renderPushTest } from '#/server/push/format'
import { classifyPushResult, sendPush } from '#/server/push/send'

describe('pushoo token 校验', () => {
  it('通道名只接受目录内的值', () => {
    expect(parsePushChannelId('bark')).toBe('bark')
    expect(parsePushChannelId('feishu')).toBe('feishu')
    expect(() => parsePushChannelId('telegram')).toThrow()
    expect(() => parsePushChannelId('unknown')).toThrow()
  })

  it('拒绝空白、控制字符与超长 token', () => {
    expect(() => normalizePushChannelToken('bark', '   ')).toThrow()
    expect(() => normalizePushChannelToken('bark', 'key with space')).toThrow()
    expect(() => normalizePushChannelToken('bark', 'key\nline')).toThrow()
    expect(() => normalizePushChannelToken('bark', 'a'.repeat(2000))).toThrow()
  })

  it('拦截本机、内网与保留地址的 Webhook', () => {
    expect(isBlockedHost('localhost')).toBe(true)
    expect(isBlockedHost('127.0.0.1')).toBe(true)
    expect(isBlockedHost('10.0.0.8')).toBe(true)
    expect(isBlockedHost('172.16.1.1')).toBe(true)
    expect(isBlockedHost('172.32.0.1')).toBe(false)
    expect(isBlockedHost('192.168.1.1')).toBe(true)
    expect(isBlockedHost('169.254.169.254')).toBe(true)
    expect(isBlockedHost('[::1]')).toBe(true)
    expect(isBlockedHost('[fd00::1]')).toBe(true)
    expect(isBlockedHost('example.com')).toBe(false)

    expect(() =>
      normalizePushChannelToken('webhook', 'http://127.0.0.1:3000/hook'),
    ).toThrow()
    expect(() =>
      normalizePushChannelToken('webhook', 'http://example.com/hook'),
    ).not.toThrow()
    expect(() =>
      normalizePushChannelToken('webhook', 'file:///etc/passwd'),
    ).toThrow()
    expect(() =>
      normalizePushChannelToken('webhook', 'https://user:pass@example.com/x'),
    ).toThrow()
  })

  it('按平台校验 token 组合格式', () => {
    expect(() => normalizePushChannelToken('wecom', 'corp#secret')).toThrow()
    expect(normalizePushChannelToken('wecom', 'corp#secret#1000002')).toBe(
      'corp#secret#1000002',
    )
    expect(() => normalizePushChannelToken('wxpusher', 'AT_only')).toThrow()
    expect(normalizePushChannelToken('wxpusher', 'AT_token#1234')).toBe(
      'AT_token#1234',
    )
    expect(() =>
      normalizePushChannelToken('discord', 'not-a-valid-token'),
    ).toThrow()
    expect(() => normalizePushChannelToken('ntfy', 'my topic')).toThrow()
    expect(normalizePushChannelToken('ntfy', 'my-topic_1')).toBe('my-topic_1')
  })
})

describe('pushoo 返回结果分类', () => {
  it('识别 pushoo 抛出的错误对象', () => {
    expect(
      classifyPushResult('bark', {
        error: new Error('Request failed with status code 500'),
      }),
    ).toContain('500')
  })

  it('钉钉 / 企业微信 / 企业微信群机器人看 errcode', () => {
    expect(
      classifyPushResult('dingtalk', { errcode: 0, errmsg: 'ok' }),
    ).toBeNull()
    expect(
      classifyPushResult('dingtalk', {
        errcode: 310000,
        errmsg: 'keywords not in content',
      }),
    ).toBe('keywords not in content')
    expect(classifyPushResult('wecom', {})).toBeTruthy()
    expect(classifyPushResult('wecombot', { errcode: 0 })).toBeNull()
  })

  it('飞书 / Lark 看 code 或 StatusCode', () => {
    expect(classifyPushResult('feishu', { code: 0, msg: 'success' })).toBeNull()
    expect(
      classifyPushResult('feishu', { code: 19001, msg: 'param invalid' }),
    ).toBe('param invalid')
    expect(classifyPushResult('lark', { StatusCode: 0 })).toBeNull()
    expect(classifyPushResult('lark', { StatusCode: 19021 })).toContain('19021')
  })

  it('Server 酱 / PushPlus / Bark / WxPusher / PushDeer 业务码', () => {
    expect(classifyPushResult('serverchan', { code: 0 })).toBeNull()
    expect(
      classifyPushResult('serverchan', { code: 40001, message: 'bad key' }),
    ).toBe('bad key')
    expect(classifyPushResult('pushplus', { code: 200 })).toBeNull()
    expect(
      classifyPushResult('pushplus', { code: 900, msg: 'token invalid' }),
    ).toBe('token invalid')
    expect(
      classifyPushResult('bark', { code: 200, message: 'success' }),
    ).toBeNull()
    expect(classifyPushResult('bark', { code: 400, message: 'failed' })).toBe(
      'failed',
    )
    expect(
      classifyPushResult('wxpusher', { code: 1000, msg: '处理成功' }),
    ).toBeNull()
    expect(
      classifyPushResult('wxpusher', { code: 1001, msg: 'appToken错误' }),
    ).toBe('appToken错误')
    expect(classifyPushResult('pushdeer', { code: 0 })).toBeNull()
    expect(
      classifyPushResult('pushdeer', { code: 1, error: 'pushkey error' }),
    ).toBe('pushkey error')
  })

  it('Qmsg / iGot / Webhook / Discord 等', () => {
    expect(classifyPushResult('qmsg', { success: true, code: 0 })).toBeNull()
    expect(
      classifyPushResult('qmsg', { success: false, msg: 'key已过期' }),
    ).toBe('key已过期')
    expect(classifyPushResult('webhook', '')).toBeNull()
    expect(classifyPushResult('webhook', { ok: true })).toBeNull()
    expect(
      classifyPushResult('discord', 'Delivered successfully, code 204.'),
    ).toBeNull()
    expect(classifyPushResult('ntfy', 'ok')).toBeNull()
  })
})

describe('pushoo 推送正文', () => {
  const base = {
    kind: 'permanent' as const,
    mailboxAddress: 'me@example.com',
    fromName: null,
    fromAddress: 'sender@example.com',
    subject: 'Hello',
    snippet: 'Body text',
    receivedAt: Date.UTC(2026, 11, 15, 10, 0, 0),
    timezone: 'UTC',
    code: '123456',
    linkUrl: 'https://mail.example.com/mail/msg_1',
  }

  it('按语言输出标签、验证码与网页链接', () => {
    const en = renderInboundPush({ ...base, locale: 'en' })
    const zh = renderInboundPush({ ...base, locale: 'zh-CN' })

    expect(en.title).toBe('New mail · Permanent')
    expect(en.content).toContain('To: me@example.com')
    expect(en.content).toContain('Code: **123456**')
    expect(en.content).toContain(
      '[Open on the web](<https://mail.example.com/mail/msg_1>)',
    )
    expect(zh.title).toBe('新邮件 · 主邮箱')
    expect(zh.content).toContain('收件：me@example.com')
    expect(zh.content).not.toContain(': me@example.com')
  })

  it('测试推送按语言输出站点名', () => {
    const en = renderPushTest({
      siteName: 'Acme Mail',
      timezone: 'UTC',
      locale: 'en',
      receivedAt: Date.UTC(2026, 11, 15, 10, 0, 0),
    })
    expect(en.title).toBe('Acme Mail push test')
    expect(en.content).toContain('Acme Mail')
  })
})

describe('Webhook SSRF 防护回归（IPv6 归一与特殊段）', () => {
  it('拦截十六进制 IPv4-mapped、IPv4-compatible、站点本地、组播与 NAT64/6to4 内嵌私网地址', () => {
    const blockedUrls = [
      'http://[::ffff:7f00:1]/admin',
      'http://[::FFFF:7F00:1]/admin',
      'http://[::ffff:a9fe:a9fe]/latest/meta-data',
      'http://[::ffff:c0a8:1]/',
      'http://[::7f00:1]/',
      'http://[::]/',
      'http://[fec0::1]/',
      'http://[ff02::1]/',
      'http://[64:ff9b::7f00:1]/',
      'http://[64:ff9b:1::7f00:1]/',
      'http://[2002:7f00:1::]/',
      'http://[fe80::1]/',
      'http://2130706433/',
      'http://0x7f000001/',
      'http://metadata.google.internal/',
      'http://foo.local/',
      'http://foo.internal/',
      'http://224.0.0.1/',
    ]
    for (const url of blockedUrls) {
      expect(isBlockedHost(new URL(url).hostname)).toBe(true)
      expect(() => normalizePushChannelToken('webhook', url)).toThrow()
    }
  })

  it('不误伤公网 IPv4 / IPv6 与公网 NAT64 地址', () => {
    expect(isBlockedHost('example.com')).toBe(false)
    expect(isBlockedHost('8.8.8.8')).toBe(false)
    expect(isBlockedHost('[2606:4700:4700::1111]')).toBe(false)
    expect(isBlockedHost('64:ff9b::808:808')).toBe(false)
  })

  describe('sendPush webhook 原生 fetch 安全行为', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    })

    it('POST JSON 载荷与 pushoo webhook 兼容，且设置 redirect:error 与 AbortSignal', async () => {
      const fetchMock = vi.fn(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      )
      vi.stubGlobal('fetch', fetchMock)

      const res = await sendPush('webhook', 'https://hooks.example.com/abc', {
        title: '标题',
        content: '正文',
      })
      expect(res).toEqual({ ok: true })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ]
      expect(url).toBe('https://hooks.example.com/abc')
      expect(init.method).toBe('POST')
      expect(init.redirect).toBe('error')
      expect(init.signal).toBeInstanceOf(AbortSignal)
      expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' })
      expect(JSON.parse(String(init.body))).toEqual({
        title: '标题',
        content: '正文',
      })
    })

    it('发送时二次校验 URL：内网地址直接拒绝且不发起网络请求', async () => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      for (const token of [
        'http://[::ffff:7f00:1]/hook',
        'http://127.0.0.1:8080/hook',
        'http://169.254.169.254/latest/meta-data',
      ]) {
        const res = await sendPush('webhook', token, {
          title: 't',
          content: 'c',
        })
        expect(res.ok).toBe(false)
      }
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('HTTP 非 2xx 返回可读错误，响应体业务失败字段仍被识别', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('denied', { status: 403 })),
      )
      expect(
        await sendPush('webhook', 'https://hooks.example.com/x', {
          title: 't',
          content: 'c',
        }),
      ).toEqual({ ok: false, error: 'Webhook 返回 HTTP 403' })

      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(
              JSON.stringify({ ok: false, description: 'bad hook' }),
              {
                status: 200,
              },
            ),
        ),
      )
      expect(
        await sendPush('webhook', 'https://hooks.example.com/x', {
          title: 't',
          content: 'c',
        }),
      ).toEqual({ ok: false, error: 'bad hook' })
    })

    it('超时会真正 abort 底层 fetch 信号，而非只放弃 Promise 等待', async () => {
      vi.useFakeTimers()
      const signals: AbortSignal[] = []
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (_url: string, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
              const signal = init?.signal as AbortSignal
              signals.push(signal)
              signal.addEventListener('abort', () =>
                reject(signal.reason ?? new Error('aborted')),
              )
            }),
        ),
      )
      const pending = sendPush('webhook', 'https://slow.example.com/hook', {
        title: 't',
        content: 'c',
      })
      await vi.advanceTimersByTimeAsync(10_100)
      const result = await pending
      expect(signals[0]?.aborted).toBe(true)
      expect(result).toEqual({ ok: false, error: '推送请求超时' })
    })
  })
})
