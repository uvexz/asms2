import { createFileRoute } from '@tanstack/react-router'

import { AppError, logError } from '#/server/errors'
import { ProviderError } from '#/server/providers'
import { readLimitedText } from '#/server/mail/validation'
import { processWebhook } from '#/server/webhooks/process'
import type { BackgroundRunner } from '#/server/mail/ingest'

export const Route = createFileRoute('/api/webhooks/$provider/$endpointId')({
  server: {
    handlers: {
      GET: async () =>
        new Response(null, { status: 405, headers: { allow: 'POST' } }),
      POST: async ({ request, params }) => {
        const headers: Record<string, string> = {}
        request.headers.forEach((value, key) => {
          headers[key.toLowerCase()] = value
        })

        try {
          const rawBody = await readLimitedText(request, 5_000_000)
          const result = await processWebhook({
            providerKind: params.provider,
            endpointId: params.endpointId,
            rawBody,
            headers,
            background: backgroundRunner(request),
          })
          return Response.json(result)
        } catch (error) {
          if (error instanceof AppError) {
            return Response.json(
              { ok: false, error: error.message },
              { status: error.status },
            )
          }
          if (error instanceof ProviderError) {
            // 验签失败＝不可重试，直接 401；载荷非法是 400，避免服务商无限重试
            const status =
              error.code === 'invalid_signature'
                ? 401
                : error.code === 'invalid_payload'
                  ? 400
                  : 502
            return Response.json(
              { ok: false, error: error.message },
              { status },
            )
          }
          // 其它错误返回 5xx 让服务商按退避策略重试
          logError('[webhook] failed:', error)
          return Response.json(
            { ok: false, error: 'webhook processing failed' },
            { status: 500 },
          )
        }
      },
    },
  },
})

/**
 * Serverless 平台在响应结束后会冻结函数实例，之后才完成的 Promise 会被丢掉。
 * Nitro 的平台适配器把 waitUntil 挂在请求对象上（Vercel / Cloudflare / srvx）；
 * 没有这个能力的平台返回 undefined，由 ingestInbound 的限时等待兜底。
 */
function backgroundRunner(request: Request): BackgroundRunner | undefined {
  const waitUntil = (
    request as Request & { waitUntil?: (task: Promise<unknown>) => void }
  ).waitUntil
  if (typeof waitUntil !== 'function') return undefined

  return (task) => {
    try {
      waitUntil.call(request, task)
    } catch {
      // 托管失败时任务本身已经开始执行：常驻进程仍会跑完，Serverless 只能放弃。
    }
  }
}
