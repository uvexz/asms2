import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { TEST_USER, setupTestDb, truncate } from '../setup/db'

import {
  addBlockEntry,
  addInboundRule,
  decideInboundForUser,
  isSenderBlocked,
  listInboundRules,
  removeInboundRule,
} from '#/server/mail/blocklist'
import { AppError } from '#/server/errors'

beforeAll(setupTestDb)
beforeEach(() => truncate('block_entry', 'inbound_rule'))

describe('黑名单匹配', () => {
  it('域名含子域名', async () => {
    const r = await addBlockEntry(TEST_USER, { value: '@Example.com' })
    expect(r.entry.kind).toBe('domain')
    expect(await isSenderBlocked(TEST_USER, 'a@example.com')).toBe(true)
    expect(await isSenderBlocked(TEST_USER, 'a@x.y.example.com')).toBe(true)
    expect(await isSenderBlocked(TEST_USER, 'a@notexample.com')).toBe(false)
  })

  it('通配与大小写', async () => {
    const r = await addBlockEntry(TEST_USER, { value: 'noreply-*@*.shop.com' })
    expect(r.entry.kind).toBe('pattern')
    expect(await isSenderBlocked(TEST_USER, 'NoReply-1@m.Shop.com')).toBe(true)
    expect(await isSenderBlocked(TEST_USER, 'hello@m.shop.com')).toBe(false)
  })

  it('地址精确', async () => {
    await addBlockEntry(TEST_USER, { value: 'Bad@Spam.io' })
    expect(await isSenderBlocked(TEST_USER, 'bad@spam.io')).toBe(true)
    expect(await isSenderBlocked(TEST_USER, 'good@spam.io')).toBe(false)
  })

  it('拒绝全通配', async () => {
    await expect(addBlockEntry(TEST_USER, { value: '*@*' })).rejects.toThrow(
      AppError,
    )
  })
})

describe('收件规则', () => {
  it('增删查与应用', async () => {
    const rule = await addInboundRule(TEST_USER, {
      match: 'news.com',
      action: 'archive',
    })
    await addInboundRule(TEST_USER, {
      match: '*@news.com',
      subjectContains: 'Weekly',
      action: 'mark_read',
    })
    expect(await listInboundRules(TEST_USER)).toHaveLength(2)

    expect(
      await decideInboundForUser(TEST_USER, 'x@a.news.com', 'weekly digest'),
    ).toEqual({ folder: 'archive', isRead: false, isStarred: false })
    expect(
      await decideInboundForUser(TEST_USER, 'x@news.com', 'WEEKLY digest'),
    ).toEqual({ folder: 'archive', isRead: true, isStarred: false })
    expect(
      await decideInboundForUser(TEST_USER, 'x@other.com', 'weekly'),
    ).toEqual({ folder: 'inbox', isRead: false, isStarred: false })

    await removeInboundRule(TEST_USER, rule.id)
    expect(await listInboundRules(TEST_USER)).toHaveLength(1)
  })
})
