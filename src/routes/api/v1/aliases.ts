import { createFileRoute } from '@tanstack/react-router'

import { authenticateApiKey } from '#/server/auth/api-key'
import { AppError, logError } from '#/server/errors'
import { createTempAlias } from '#/server/mail/mailbox'
import { apiAliasCreateSchema, parseJsonBody } from '#/server/mail/validation'

/**
 * addy.io 兼容接口:Bitwarden「生成器 → 用户名 → 转发邮箱别名 → Addy.io」
 * 会 POST {baseUrl}/api/v1/aliases,并在响应里读 `data.email`。
 *
 * 本站不做转发:创建出来的就是别名邮箱,邮件在本站邮箱列表中查看。
 * 因此这里只复用别名邮箱的生命周期与配额,不引入新的数据模型。
 */

/**
 * Bitwarden Web Vault 从云端页面直接发请求;浏览器扩展 / 桌面端不受 CORS 限制。
 * 带上宽松 CORS(鉴权仍靠 Bearer API Key)可让 Web Vault 在 CSP 放行时也能用。
 */
const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, x-api-key',
  'access-control-max-age': '86400',
} as const

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: CORS_HEADERS })
}

function aliasErrorResponse(error: unknown): Response {
  if (error instanceof AppError) {
    return json(
      {
        // Addy.io 的错误体带顶层 message;同时保留本站统一错误结构。
        message: error.message,
        ok: false,
        error: { code: error.code, message: error.message },
      },
      error.status,
    )
  }
  logError('[api/v1/aliases]', error)
  return json(
    {
      message: '服务器内部错误,请稍后重试',
      ok: false,
      error: { code: 'internal', message: '服务器内部错误,请稍后重试' },
    },
    500,
  )
}

export const Route = createFileRoute('/api/v1/aliases')({
  server: {
    handlers: {
      OPTIONS: async () =>
        new Response(null, { status: 204, headers: CORS_HEADERS }),
      POST: async ({ request }) => {
        try {
          const {
            user,
            mailboxId: scoped,
            scope,
          } = await authenticateApiKey(request)
          if (scoped || scope === 'agent') {
            throw new AppError(
              'forbidden',
              scope === 'agent'
                ? 'Agent 专用 API Key 只能创建 Agent 邮箱'
                : '该 API Key 绑定了单个邮箱,不能新建邮箱',
              403,
            )
          }

          const body = await parseJsonBody(request, apiAliasCreateSchema)
          const mailbox = await createTempAlias(user.id, {
            domain: body.domain,
            description: body.description,
          })

          return json(
            {
              data: {
                id: mailbox.id,
                email: mailbox.address,
                description: body.description ?? null,
                domain: mailbox.domain,
                active: true,
                created_at: new Date(mailbox.createdAt).toISOString(),
                expires_at: mailbox.expiresAt
                  ? new Date(mailbox.expiresAt).toISOString()
                  : null,
                retained: mailbox.retained,
              },
            },
            201,
          )
        } catch (error) {
          return aliasErrorResponse(error)
        }
      },
    },
  },
})
