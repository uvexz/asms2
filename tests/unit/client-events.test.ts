import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class FakeEventSource {
  static instances: FakeEventSource[] = []

  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  close = vi.fn()

  constructor(public readonly url: string) {
    FakeEventSource.instances.push(this)
  }

  addEventListener() {}
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
  FakeEventSource.instances = []
  vi.stubGlobal('window', { EventSource: FakeEventSource })
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: vi.fn(),
  })
  vi.stubGlobal('EventSource', FakeEventSource)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('subscribeServerEvents', () => {
  it('SSE 关闭（enabled=false）时不创建 EventSource，也不产生任何重连定时器', async () => {
    const { subscribeServerEvents } = await import('#/lib/events')
    const listener = vi.fn()
    const unsubscribe = subscribeServerEvents(listener, false)

    expect(FakeEventSource.instances).toHaveLength(0)
    vi.advanceTimersByTime(120_000)
    expect(FakeEventSource.instances).toHaveLength(0)

    unsubscribe()
    expect(listener).not.toHaveBeenCalled()
  })

  it('SSE 开启时建立连接，退订后关闭且不再重连', async () => {
    const { subscribeServerEvents } = await import('#/lib/events')
    const unsubscribe = subscribeServerEvents(() => undefined, true)

    expect(FakeEventSource.instances).toHaveLength(1)
    const source = FakeEventSource.instances[0]
    source.onopen?.()
    source.onerror?.()

    unsubscribe()
    vi.advanceTimersByTime(120_000)
    expect(source.close).toHaveBeenCalled()
    expect(FakeEventSource.instances).toHaveLength(1)
  })
})
