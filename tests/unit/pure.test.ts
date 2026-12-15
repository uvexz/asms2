import { describe, expect, it } from 'vitest'

import {
  decryptSecret,
  encryptSecret,
  safeEqual,
} from '#/server/crypto/secret-box'
import { isUniqueConstraintError } from '#/server/errors'
import { usageDateFor } from '#/server/mail/quota'
import { quotaHourBucket } from '#/server/mail/mailbox-quota'

describe('secret-box', () => {
  it('加解密往返', () => {
    const box = encryptSecret('re_live_key_123')
    expect(box.startsWith('v1.')).toBe(true)
    expect(decryptSecret(box)).toBe('re_live_key_123')
  })

  it('同一明文每次密文不同（随机 IV）', () => {
    expect(encryptSecret('x')).not.toBe(encryptSecret('x'))
  })

  it('密文被篡改时拒绝解密', () => {
    const parts = encryptSecret('secret').split('.')
    parts[3] = Buffer.from('tampered').toString('base64url')
    expect(() => decryptSecret(parts.join('.'))).toThrow()
  })

  it('空值返回空串，格式非法抛错', () => {
    expect(decryptSecret(null)).toBe('')
    expect(() => decryptSecret('v2.a.b.c')).toThrow()
  })

  it('空字符串密文可以往返（无需 API Key 的服务商）', () => {
    const box = encryptSecret('')
    expect(decryptSecret(box)).toBe('')
  })

  it('safeEqual', () => {
    expect(safeEqual('abc', 'abc')).toBe(true)
    expect(safeEqual('abc', 'abd')).toBe(false)
    expect(safeEqual('abc', 'abcd')).toBe(false)
  })
})

describe('isUniqueConstraintError', () => {
  it('识别被 cause 包裹的 SQLite 约束错误', () => {
    const inner = Object.assign(
      new Error('UNIQUE constraint failed: mailbox.address'),
      {
        code: 'SQLITE_CONSTRAINT_UNIQUE',
      },
    )
    const outer = new Error('Failed query', {
      cause: new Error('wrap', { cause: inner }),
    })
    expect(isUniqueConstraintError(outer)).toBe(true)
  })

  it('普通错误与循环 cause 不误判、不死循环', () => {
    const a: { message: string; cause?: unknown } = { message: 'boom' }
    a.cause = a
    expect(isUniqueConstraintError(a)).toBe(false)
    expect(isUniqueConstraintError(null)).toBe(false)
  })
})

describe('配额时间键', () => {
  it('按站点时区切日', () => {
    const t = new Date('2026-12-09T17:30:00Z')
    expect(usageDateFor('UTC', t)).toBe('2026-12-09')
    expect(usageDateFor('Asia/Shanghai', t)).toBe('2026-12-10')
  })

  it('非法时区退化为 UTC 而不是抛错', () => {
    const t = new Date('2026-12-09T17:30:00Z')
    expect(usageDateFor('Not/AZone', t)).toBe('2026-12-09')
  })

  it('同一自然小时共用桶', () => {
    const base = Date.UTC(2026, 11, 9, 10, 0, 0)
    expect(quotaHourBucket(base)).toBe(quotaHourBucket(base + 3_599_999))
    expect(quotaHourBucket(base)).not.toBe(quotaHourBucket(base + 3_600_000))
  })
})
