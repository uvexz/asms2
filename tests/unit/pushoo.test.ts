import { describe, expect, it } from 'vitest'

import {
  isBlockedHost,
  normalizePushChannelToken,
  parsePushChannelId,
} from '#/server/push/catalog'
import { renderInboundPush, renderPushTest } from '#/server/push/format'
import { classifyPushResult } from '#/server/push/send'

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
