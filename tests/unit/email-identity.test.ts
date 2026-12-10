import { describe, expect, it } from 'vitest'

import {
  emailIdentityConflictMessage,
  emailIdentityDomain,
  emailIdentityKey,
  isSameEmailIdentity,
} from '#/lib/email-identity'

describe('emailIdentityKey', () => {
  it('点与 + 后缀不参与区分', () => {
    const canonical = 'username@example.com'
    for (const address of [
      'username@example.com',
      'user.name@example.com',
      'user.name+news@example.com',
      'username+news@example.com',
      ' User.Name+News@Example.COM ',
    ]) {
      expect(emailIdentityKey(address)).toBe(canonical)
    }
  })

  it('多个 + 只保留第一个 + 之前的部分', () => {
    expect(emailIdentityKey('a+b+c@example.com')).toBe('a@example.com')
  })

  it('域名参与区分（域名里的点不能被剥掉）', () => {
    expect(emailIdentityKey('user.name@mail.example.com')).toBe(
      'username@mail.example.com',
    )
    expect(
      isSameEmailIdentity('username@example.com', 'username@mail.example.com'),
    ).toBe(false)
  })

  it('local-part 不同的地址不合并', () => {
    expect(
      isSameEmailIdentity('username@example.com', 'user.name2@example.com'),
    ).toBe(false)
  })

  it('无法归一时返回 null', () => {
    expect(emailIdentityKey('')).toBeNull()
    expect(emailIdentityKey('@example.com')).toBeNull()
    expect(emailIdentityKey('username@')).toBeNull()
    expect(emailIdentityKey('+tag@example.com')).toBeNull()
    expect(emailIdentityKey('.@example.com')).toBeNull()
    expect(emailIdentityKey('not-an-email')).toBeNull()
  })

  it('任一地址非法时 isSameEmailIdentity 为 false', () => {
    expect(isSameEmailIdentity('not-an-email', 'not-an-email')).toBe(false)
  })

  it('emailIdentityDomain 取归一后的域名', () => {
    expect(emailIdentityDomain('user.name+tag@Example.com')).toBe('example.com')
    expect(emailIdentityDomain('nope')).toBeNull()
  })

  it('冲突文案点明点与 + 不参与区分', () => {
    const message = emailIdentityConflictMessage()
    expect(message).toContain('已被注册')
    expect(message).toContain('+')
  })
})
