import { describe, expect, it } from 'vitest'

import {
  firstMessageId,
  normalizeMessageId,
  threadKeyFor,
} from '#/server/mail/thread'

describe('会话键', () => {
  it('优先取 References 首项（会话根）', () => {
    expect(
      threadKeyFor('Re: x', 'a@b.c', {
        references: '<root@x> <mid@x>',
        'in-reply-to': '<mid@x>',
        'message-id': '<me@x>',
      }),
    ).toBe('<root@x>')
  })
  it('无 References 时取 In-Reply-To', () => {
    expect(threadKeyFor('Re: x', 'a@b.c', { 'in-reply-to': '<mid@x>' })).toBe(
      '<mid@x>',
    )
  })
  it('首封邮件用自身 Message-ID，回复能与之归并', () => {
    const first = threadKeyFor('hi', 'a@b.c', { 'message-id': '<me@x>' })
    const reply = threadKeyFor('Re: hi', 'z@y.x', { 'in-reply-to': '<me@x>' })
    expect(first).toBe(reply)
  })
  it('没有任何头时按发件人+主题，去掉中英文前缀', () => {
    expect(threadKeyFor('回复：Re: 报价', 'A@B.C', {})).toBe('a@b.c|报价')
  })
  it('Message-ID 归一', () => {
    expect(normalizeMessageId('abc@x')).toBe('<abc@x>')
    expect(normalizeMessageId(' <abc@x> ')).toBe('<abc@x>')
    expect(normalizeMessageId('')).toBeNull()
    expect(firstMessageId('garbage')).toBeNull()
  })
})
