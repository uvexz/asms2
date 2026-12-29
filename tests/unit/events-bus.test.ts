import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  acquireSseSlot,
  getSseConnectionStats,
  publishUserEvent,
  releaseSseSlot,
  replayUserEvents,
  resetEventBusForTests,
  subscribeUserEvents,
} from '#/server/events/bus'
import type { UserEvent } from '#/server/events/types'

beforeEach(() => {
  resetEventBusForTests()
  vi.stubEnv('VERCEL', '')
  vi.stubEnv('SSE_ENABLED', '1')
})

afterEach(() => vi.unstubAllEnvs())

describe('用户事件总线', () => {
  it('按 userId 隔离，事件只到订阅者', () => {
    const a: UserEvent[] = []
    const b: UserEvent[] = []
    const unsubA = subscribeUserEvents('u_a', (event) => a.push(event))
    const unsubB = subscribeUserEvents('u_b', (event) => b.push(event))

    publishUserEvent('u_a', {
      type: 'mail.received',
      messageId: 'm1',
      mailboxId: 'mb1',
    })

    expect(a).toHaveLength(1)
    expect(b).toHaveLength(0)
    expect(a[0]).toMatchObject({ type: 'mail.received', messageId: 'm1' })

    unsubA()
    unsubB()
  })

  it('退订后不再收到事件，空订阅会被清掉', () => {
    let count = 0
    const unsub = subscribeUserEvents('u_a', () => {
      count += 1
    })
    unsub()
    publishUserEvent('u_a', { type: 'mail.changed', messageId: 'm1' })
    expect(count).toBe(0)
  })

  it('按 lastEventId 补发后续事件', () => {
    const seen: UserEvent[] = []
    const unsub = subscribeUserEvents('u_a', (event) => seen.push(event))
    publishUserEvent('u_a', { type: 'mail.changed', messageId: 'm1' })
    publishUserEvent('u_a', { type: 'mail.changed', messageId: 'm2' })
    publishUserEvent('u_a', { type: 'mail.changed', messageId: 'm3' })
    unsub()

    const replayed = replayUserEvents('u_a', seen[0].id)
    expect(replayed.map((event) => event.id)).toEqual([seen[1].id, seen[2].id])
    expect(replayUserEvents('u_a', 'unknown')).toEqual([])
  })

  it('SSE 关闭时 publishUserEvent 直接短路，不通知本地订阅者', () => {
    const seen: UserEvent[] = []
    const unsub = subscribeUserEvents('u_a', (event) => seen.push(event))

    vi.stubEnv('SSE_ENABLED', '0')
    publishUserEvent('u_a', { type: 'mail.changed', messageId: 'm1' })
    expect(seen).toHaveLength(0)
    unsub()
  })

  it('连接槽位按用户和全局上限回收', () => {
    expect(acquireSseSlot('u_a', 2, 2)).toBe(true)
    expect(acquireSseSlot('u_a', 2, 2)).toBe(true)
    expect(acquireSseSlot('u_a', 2, 2)).toBe(false)
    expect(getSseConnectionStats()).toEqual({ total: 2, users: 1 })
    releaseSseSlot('u_a')
    expect(acquireSseSlot('u_b', 2, 2)).toBe(true)
    releaseSseSlot('u_a')
    releaseSseSlot('u_b')
    expect(getSseConnectionStats()).toEqual({ total: 0, users: 0 })
  })
})
