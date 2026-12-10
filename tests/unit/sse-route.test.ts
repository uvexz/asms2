import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('#/server/auth/guards', () => ({
  requireVerifiedUser: async () => ({ id: 'u_sse' }),
}))

vi.mock('#/server/events/config', () => ({ isSseEnabled: () => true }))

const { Route } = await import('#/routes/api/events')
const { publishUserEvent, resetEventBusForTests } =
  await import('#/server/events/bus')

type Handler = (input: { request: Request }) => Promise<Response>
const handler = (
  Route as unknown as {
    options: { server: { handlers: { GET: Handler } } }
  }
).options.server.handlers.GET

const decoder = new TextDecoder()

afterEach(() => resetEventBusForTests())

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
    expect(decoder.decode(ready.value)).toContain('event: ready')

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
})
