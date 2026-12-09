import { describe, expect, it } from 'vitest'

import {
  decideInboundPlacement,
  detectBlockKind,
  globMatch,
  matchesSender,
  normalizeDomain,
  normalizePattern,
} from '#/server/mail/blocklist-match'
import type { InboundRuleLike } from '#/server/mail/blocklist-match'

describe('detectBlockKind / normalize', () => {
  it('自动识别类型', () => {
    expect(detectBlockKind('a@b.com')).toBe('address')
    expect(detectBlockKind('example.com')).toBe('domain')
    expect(detectBlockKind('@example.com')).toBe('domain')
    expect(detectBlockKind('noreply-*@*.example.com')).toBe('pattern')
  })

  it('域名归一化', () => {
    expect(normalizeDomain('@Example.COM.')).toBe('example.com')
    expect(normalizeDomain('bad domain')).toBeNull()
  })

  it('通配串校验', () => {
    expect(normalizePattern('NoReply-**@*.Example.com')).toBe(
      'noreply-*@*.example.com',
    )
    expect(normalizePattern('*')).toBeNull()
    expect(normalizePattern('*@*')).toBeNull()
    expect(normalizePattern('a%*@x.com')).toBeNull()
    expect(normalizePattern(`${'a'.repeat(300)}*`)).toBeNull()
  })
})

describe('matchesSender', () => {
  it('域名匹配自身与子域名', () => {
    const e = { kind: 'domain' as const, value: 'example.com' }
    expect(matchesSender(e, 'a@example.com')).toBe(true)
    expect(matchesSender(e, 'a@mail.sub.example.com')).toBe(true)
    expect(matchesSender(e, 'a@notexample.com')).toBe(false)
    expect(matchesSender(e, 'a@example.com.evil.io')).toBe(false)
  })

  it('通配匹配且不区分大小写', () => {
    const e = { kind: 'pattern' as const, value: 'noreply-*@*.example.com' }
    expect(matchesSender(e, 'NoReply-Bot@mail.Example.com')).toBe(true)
    expect(matchesSender(e, 'noreply-x@example.com')).toBe(false)
    expect(matchesSender(e, 'reply-x@mail.example.com')).toBe(false)
  })

  it('地址精确匹配', () => {
    const e = { kind: 'address' as const, value: 'a@b.com' }
    expect(matchesSender(e, 'A@B.com')).toBe(true)
    expect(matchesSender(e, 'aa@b.com')).toBe(false)
  })

  it('病态通配串不会卡死', () => {
    const start = Date.now()
    expect(globMatch('*a*a*a*a*a*a*a*b', 'a'.repeat(5000))).toBe(false)
    expect(Date.now() - start).toBeLessThan(1000)
  })
})

describe('decideInboundPlacement', () => {
  const rule = (r: Partial<InboundRuleLike>): InboundRuleLike => ({
    matchKind: 'domain',
    matchValue: 'shop.com',
    subjectContains: null,
    action: 'archive',
    ...r,
  })

  it('无命中保持默认', () => {
    expect(
      decideInboundPlacement([rule({})], { from: 'a@other.com', subject: 'x' }),
    ).toEqual({ folder: 'inbox', isRead: false, isStarred: false })
  })

  it('多规则叠加，回收站优先', () => {
    const p = decideInboundPlacement(
      [
        rule({ action: 'trash' }),
        rule({ action: 'archive' }),
        rule({ action: 'star' }),
        rule({ action: 'mark_read' }),
      ],
      { from: 'a@m.shop.com', subject: 'Hi' },
    )
    expect(p).toEqual({ folder: 'trash', isRead: true, isStarred: true })
  })

  it('主题包含条件（不区分大小写）', () => {
    const rules = [rule({ subjectContains: '账单', action: 'star' })]
    expect(
      decideInboundPlacement(rules, { from: 'a@shop.com', subject: '本月账单' })
        .isStarred,
    ).toBe(true)
    expect(
      decideInboundPlacement(rules, { from: 'a@shop.com', subject: '促销' })
        .isStarred,
    ).toBe(false)
  })
})
