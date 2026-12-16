import { describe, expect, it } from 'vitest'

import {
  addRecipientTokens,
  collectRecipients,
  commitRecipientInput,
  parseRecipientInput,
  recipientsFromString,
  serializeRecipients,
  splitRecipientTokens,
} from '#/components/mail/compose/recipients'

describe('写信收件人解析', () => {
  it('逗号、分号与换行都能分开地址', () => {
    expect(
      splitRecipientTokens(
        'a@example.com, b@example.com; c@example.com\nd@example.com',
      ),
    ).toEqual([
      'a@example.com',
      'b@example.com',
      'c@example.com',
      'd@example.com',
    ])
  })

  it('引号里的逗号和尖括号里的内容不拆开', () => {
    expect(
      splitRecipientTokens('"Doe, John" <john@example.com>, jane@example.com'),
    ).toEqual(['"Doe, John" <john@example.com>', 'jane@example.com'])
  })

  it('输入中的分隔符实时变成 chip，最后一段留在输入框', () => {
    expect(parseRecipientInput('alice@example.com, bob@example.com')).toEqual({
      tokens: ['alice@example.com'],
      text: 'bob@example.com',
    })
    expect(parseRecipientInput('alice@example.com, ')).toEqual({
      tokens: ['alice@example.com'],
      text: '',
    })
  })

  it('按邮箱地址去重，不区分大小写', () => {
    expect(
      addRecipientTokens(
        ['Alice@Example.com'],
        ['alice@example.com', 'bob@example.com'],
      ),
    ).toEqual(['Alice@Example.com', 'bob@example.com'])
  })

  it('失焦/回车时确认最后一段，空输入不会产生空 chip', () => {
    expect(
      commitRecipientInput({
        tokens: ['alice@example.com'],
        text: '  bob@example.com ',
      }),
    ).toEqual({
      tokens: ['alice@example.com', 'bob@example.com'],
      text: '',
    })
    expect(
      commitRecipientInput({ tokens: ['alice@example.com'], text: '   ' }),
    ).toEqual({ tokens: ['alice@example.com'], text: '' })
  })

  it('提交时把未确认的最后一段也带上', () => {
    expect(
      collectRecipients({
        tokens: ['alice@example.com'],
        text: 'bob@example.com, carol@example.com',
      }),
    ).toEqual(['alice@example.com', 'bob@example.com', 'carol@example.com'])
    expect(
      serializeRecipients({
        tokens: ['alice@example.com'],
        text: 'bob@example.com',
      }),
    ).toBe('alice@example.com, bob@example.com')
  })

  it('从草稿字符串恢复时全部直接成为 chip', () => {
    expect(recipientsFromString('a@example.com, b@example.com')).toEqual({
      tokens: ['a@example.com', 'b@example.com'],
      text: '',
    })
  })
})
