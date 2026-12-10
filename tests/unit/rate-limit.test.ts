import { describe, expect, it, beforeEach } from 'vitest'

import { checkRateLimit, resetRateLimits } from '#/server/security/rate-limit'

describe('checkRateLimit', () => {
  beforeEach(() => {
    resetRateLimits()
  })

  it('窗口内放行到上限，超出即拒', () => {
    for (let i = 0; i < 3; i += 1) {
      expect(checkRateLimit('k', 3, 60_000).allowed).toBe(true)
    }
    const denied = checkRateLimit('k', 3, 60_000)
    expect(denied.allowed).toBe(false)
    expect(denied.retryAfterSeconds).toBeGreaterThan(0)
    expect(denied.retryAfterSeconds).toBeLessThanOrEqual(60)
  })

  it('remaining 逐次递减', () => {
    expect(checkRateLimit('k', 3, 60_000).remaining).toBe(2)
    expect(checkRateLimit('k', 3, 60_000).remaining).toBe(1)
    expect(checkRateLimit('k', 3, 60_000).remaining).toBe(0)
  })

  it('不同 key 互不影响', () => {
    expect(checkRateLimit('a', 1, 60_000).allowed).toBe(true)
    expect(checkRateLimit('a', 1, 60_000).allowed).toBe(false)
    expect(checkRateLimit('b', 1, 60_000).allowed).toBe(true)
  })

  it('窗口过期后重新计数', async () => {
    expect(checkRateLimit('k', 1, 20).allowed).toBe(true)
    expect(checkRateLimit('k', 1, 20).allowed).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(checkRateLimit('k', 1, 20).allowed).toBe(true)
  })

  it('桶被随机 key 撑满时放行而不是拒绝', () => {
    // 桶上限 10_000；塞满未过期的 key 后仍应放行（fail-open），且不再增长
    for (let i = 0; i < 10_000; i += 1) {
      expect(checkRateLimit(`flood-${i}`, 1, 60_000).allowed).toBe(true)
    }
    expect(checkRateLimit('overflow', 1, 60_000).allowed).toBe(true)
    expect(checkRateLimit('overflow', 1, 60_000).allowed).toBe(true)
  })
})
