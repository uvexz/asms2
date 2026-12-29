import { describe, expect, it, vi } from 'vitest'

import { AppError } from '#/server/errors'

const mocks = vi.hoisted(() => ({
  processWebhook: vi.fn(),
  recordOversizeWebhook: vi.fn(),
}))

vi.mock('#/server/webhooks/process', () => ({
  processWebhook: mocks.processWebhook,
  recordOversizeWebhook: mocks.recordOversizeWebhook,
}))

const { Route } = await import('#/routes/api/webhooks/$provider/$endpointId')

type PostHandler = (input: {
  request: Request
  params: { provider: string; endpointId: string }
}) => Promise<Response>

const postHandler = (
  Route as unknown as {
    options: { server: { handlers: { POST: PostHandler } } }
  }
).options.server.handlers.POST

function callRoute() {
  return postHandler({
    request: new Request('https://mail.example.com/api/webhooks/vps/ep_test', {
      method: 'POST',
      body: '{}',
    }),
    params: { provider: 'vps', endpointId: 'ep_test' },
  })
}

describe('Webhook HTTP 路由对处理中事件的状态码映射', () => {
  it('事件正在处理中（AppError 503）返回 503 且带 Retry-After 头，绝不返回 200', async () => {
    mocks.processWebhook.mockRejectedValueOnce(
      new AppError(
        'webhook_in_progress',
        'Webhook 事件正在处理中，请稍后重试',
        503,
      ),
    )
    const response = await callRoute()
    expect(response.status).toBe(503)
    expect(response.headers.get('retry-after')).toBe('15')
  })

  it('普通参数错误（400）不带 Retry-After', async () => {
    mocks.processWebhook.mockRejectedValueOnce(
      new AppError('validation_failed', 'bad payload', 400),
    )
    const response = await callRoute()
    expect(response.status).toBe(400)
    expect(response.headers.get('retry-after')).toBeNull()
  })
})
