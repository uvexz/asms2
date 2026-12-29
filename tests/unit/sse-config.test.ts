import { afterEach, describe, expect, it, vi } from 'vitest'

import { isSseEnabled } from '#/server/events/config'

afterEach(() => vi.unstubAllEnvs())

describe('isSseEnabled', () => {
  it('自托管未显式配置时默认开启', () => {
    vi.stubEnv('VERCEL', '')
    vi.stubEnv('SSE_ENABLED', '')
    expect(isSseEnabled()).toBe(true)
  })

  it('Vercel 未显式配置时默认关闭，避免无限 SSE 顶满 maxDuration', () => {
    vi.stubEnv('VERCEL', '1')
    vi.stubEnv('SSE_ENABLED', '')
    expect(isSseEnabled()).toBe(false)
  })

  it('SSE_ENABLED 显式 0/1 优先于平台默认值', () => {
    vi.stubEnv('VERCEL', '1')
    vi.stubEnv('SSE_ENABLED', '1')
    expect(isSseEnabled()).toBe(true)

    vi.stubEnv('VERCEL', '')
    vi.stubEnv('SSE_ENABLED', '0')
    expect(isSseEnabled()).toBe(false)
  })
})
