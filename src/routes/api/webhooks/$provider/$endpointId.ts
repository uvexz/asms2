import { createFileRoute } from '@tanstack/react-router'
import { getIP } from 'better-auth/api'

import { ipAddressOptions } from '#/server/auth/client-ip'
import { AppError, logError } from '#/server/errors'
import { ProviderError } from '#/server/providers'
import { readLimitedText } from '#/server/mail/validation'
import { checkRateLimit } from '#/server/security/rate-limit'
import {
  processWebhook,
  recordOversizeWebhook,
} from '#/server/webhooks/process'
import type { BackgroundRunner } from '#/server/mail/ingest'

/**
 * 单 IP 每分钟允许的 Webhook 请求数。
 *
 * 验签前就要把 body 读进内存（服务商把签名放在 body / header 上），所以这是
 * 「未认证也能消耗内存」的入口，必须在读流之前限流。默认值给得宽：服务商可能
 * 从少数几个 IP 突发推送，限太紧会丢邮件；真被刷时它仍然把单实例的内存压力
 * 压在 600 × 5MB 以内。流量更大的部署用 WEBHOOK_RATE_LIMIT 调高。
 */
const RATE_LIMIT = Math.max(1, Number(process.env.WEBHOOK_RATE_LIMIT) || 600)
const RATE_WINDOW_MS = 60_000
/** 保留 5MB：AhaSend / Groundmail 的路由事件直接带附件 base64，1MB 会误杀带附件的来信 */
const MAX_BODY_CHARS = 5_000_000

/** 与 Better Auth 限流、审计日志同一套 IP 口径（见 auth/client-ip.ts） */
function clientIp(request: Request): string {
  try {
    return (
      getIP(request.headers, { advanced: { ipAddress: ipAddressOptions() } }) ??
      'unknown'
    )
  } catch {
    return 'unknown'
  }
}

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

        // 顺序要紧：限流 → Content-Length → 读流 → 验签。反过来就等于把
        // 「未认证的内存放大」原样留给攻击者。
        const limit = checkRateLimit(
          `webhook:${clientIp(request)}`,
          RATE_LIMIT,
          RATE_WINDOW_MS,
        )
        if (!limit.allowed) {
          return Response.json(
            { ok: false, error: 'too many requests' },
            {
              status: 429,
              headers: { 'retry-after': String(limit.retryAfterSeconds) },
            },
          )
        }

        try {
          const rawBody = await readLimitedText(request, MAX_BODY_CHARS)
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
            if (error.status === 413) {
              // 超限请求连验签都没走到：留一条 failed 事件供后台排查，再返回 413。
              const contentLength = Number(
                request.headers.get('content-length') ?? 0,
              )
              await recordOversizeWebhook({
                providerKind: params.provider,
                endpointId: params.endpointId,
                headers,
                contentLength: Number.isFinite(contentLength)
                  ? contentLength
                  : 0,
              })
            }
            return Response.json(
              { ok: false, error: error.message },
              {
                status: error.status,
                // 503（事件仍在处理中）带 Retry-After，Go spool 与服务商均按此或退避稍后重投
                ...(error.status === 503
                  ? { headers: { 'retry-after': '15' } }
                  : {}),
              },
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
