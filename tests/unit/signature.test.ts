import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  svixSignatureKeys,
  verifyStandardSignature,
} from '#/server/providers/signature'

const SECRET = 'whsec_' + Buffer.from('super-secret-key').toString('base64')
const body = JSON.stringify({ type: 'email.received', data: { id: 'x' } })

function sign(id: string, ts: string, raw: string, key: Buffer) {
  return (
    'v1,' +
    createHmac('sha256', key).update(`${id}.${ts}.${raw}`).digest('base64')
  )
}

function headers(
  overrides: Partial<Record<'id' | 'timestamp' | 'signature', string>> = {},
) {
  const ts = String(Math.floor(Date.now() / 1000))
  const key = Buffer.from('super-secret-key')
  return {
    id: 'msg_1',
    timestamp: ts,
    signature: sign('msg_1', ts, body, key),
    ...overrides,
  }
}

const verify = (h: ReturnType<typeof headers>, raw = body) =>
  verifyStandardSignature({
    rawBody: raw,
    headers: h,
    keys: svixSignatureKeys(SECRET),
    label: 'test',
  })

describe('Standard Webhooks / Svix 验签', () => {
  it('合法签名通过（base64 解码后的密钥）', () => {
    expect(() => verify(headers())).not.toThrow()
  })

  it('多个签名中任意一个匹配即通过（密钥轮换）', () => {
    const h = headers()
    expect(() =>
      verify({ ...h, signature: `v1,AAAA ${h.signature}` }),
    ).not.toThrow()
  })

  it('请求体被篡改 → 拒绝', () => {
    expect(() => verify(headers(), body + ' ')).toThrow(/签名校验失败/)
  })

  it('缺少签名头 → 拒绝', () => {
    expect(() => verify({ ...headers(), signature: '' })).toThrow(/缺少签名头/)
  })

  it('时间戳超出 5 分钟窗口 → 拒绝（防重放）', () => {
    const ts = String(Math.floor(Date.now() / 1000) - 301)
    const h = {
      id: 'msg_1',
      timestamp: ts,
      signature: sign('msg_1', ts, body, Buffer.from('super-secret-key')),
    }
    expect(() => verify(h)).toThrow(/过期/)
  })

  it('非数字时间戳 → 拒绝', () => {
    expect(() => verify({ ...headers(), timestamp: 'abc' })).toThrow(
      /时间戳不合法/,
    )
  })

  it('错误密钥 → 拒绝', () => {
    expect(() =>
      verifyStandardSignature({
        rawBody: body,
        headers: headers(),
        keys: svixSignatureKeys('whsec_d3Jvbmc='),
        label: 'test',
      }),
    ).toThrow(/签名校验失败/)
  })

  it('svixSignatureKeys 同时给出原文与解码值', () => {
    const keys = svixSignatureKeys(SECRET)
    expect(keys).toHaveLength(2)
    expect(keys[1]?.toString()).toBe('super-secret-key')
    expect(svixSignatureKeys('plain')).toHaveLength(1)
  })
})
