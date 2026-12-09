import { vi } from 'vitest'

import type {
  MailProvider,
  SendResult,
  VerifiedWebhookEvent,
} from '#/server/providers'

/**
 * 可编程的假服务商：send 默认成功并计数；verifyWebhook 把请求体当作已归一事件返回，
 * 签名头 x-test-sig 不等于 'ok' 时抛 ProviderError（模拟验签失败）。
 */
export function createFakeProvider() {
  let counter = 0
  const send = vi.fn<MailProvider['send']>(
    async (msg): Promise<SendResult> => ({
      providerMessageId: `pm_${msg.idempotencyKey.slice(-8)}_${(counter += 1)}`,
      status: 'sent' as const,
    }),
  )
  const getInbound = vi.fn<MailProvider['getInbound']>(async () => ({
    html: '<p>hello</p>',
    text: 'hello',
    headers: {},
  }))
  const provider: MailProvider = {
    kind: 'resend',
    capabilities: {
      send: true,
      receive: true,
      domainApi: false,
      webhook: true,
    },
    send,
    getInbound,
    verifyWebhook: (rawBody, headers) => {
      if (headers['x-test-sig'] !== 'ok') {
        throw Object.assign(new Error('签名校验失败'), {
          name: 'ProviderError',
          code: 'invalid_signature',
        })
      }
      return JSON.parse(rawBody) as VerifiedWebhookEvent
    },
  }
  return { provider, send, getInbound }
}
