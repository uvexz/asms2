import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('#/server/auth/guards', () => ({
  requireVerifiedUser: async () => ({ id: 'u_sse' }),
}))

const sseState = vi.hoisted(() => ({ enabled: true }))

vi.mock('#/server/events/config', () => ({
  isSseEnabled: () => sseState.enabled,
}))

const { Route } = await import('#/routes/api/events')
const { getSseConnectionStats, publishUserEvent, resetEventBusForTests } =
  await import('#/server/events/bus')

type Handler = (input: { request: Request }) => Promise<Response>
const handler = (
  Route as unknown as {
    options: { server: { handlers: { GET: Handler } } }
  }
).options.server.handlers.GET

const decoder = new TextDecoder()

afterEach(() => {
  sseState.enabled = true
  resetEventBusForTests()
})

describe('GET /api/events', () => {
  it('返回 SSE 响应头，先发 ready，再推送用户事件', async () => {
    resetEventBusForTests()
    const abort = new AbortController()
    const response = await handler({
      request: new Request('http://localhost/api/events', {
        signal: abort.signal,
      }),
    })

    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(response.headers.get('x-accel-buffering')).toBe('no')

    const reader = response.body!.getReader()
    const retry = await reader.read()
    expect(decoder.decode(retry.value)).toContain('retry: 3000')
    const ready = await reader.read()
    const readyText = decoder.decode(ready.value)
    expect(readyText).toContain('event: ready')
    expect(readyText).not.toContain('connections')

    publishUserEvent('u_sse', {
      type: 'mail.received',
      messageId: 'm1',
      mailboxId: 'mb1',
    })
    const event = await reader.read()
    const text = decoder.decode(event.value)
    expect(text).toContain('event: mail.received')
    expect(text).toContain('"messageId":"m1"')

    abort.abort()
    await reader.cancel()
  })

  it('SSE 关闭时返回 503 JSON，且不占连接槽位', async () => {
    sseState.enabled = false
    const response = await handler({
      request: new Request('http://localhost/api/events'),
    })

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      ok: false,
      error: 'SSE 已关闭',
    })
    expect(getSseConnectionStats()).toEqual({ total: 0, users: 0 })
  })
})
