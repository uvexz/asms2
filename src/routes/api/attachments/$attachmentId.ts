import { createFileRoute } from '@tanstack/react-router'

import { authenticateApiKey } from '#/server/auth/api-key'
import { requireVerifiedUser } from '#/server/auth/guards'
import { resolveAttachmentDownload } from '#/server/mail/attachment-download'
import { apiErrorResponse } from '#/server/mail/validation'

function hasApiKeyHeader(request: Request): boolean {
  return Boolean(
    request.headers.get('x-api-key') ??
    request.headers.get('authorization')?.match(/^Bearer\s+/i),
  )
}

export const Route = createFileRoute('/api/attachments/$attachmentId')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        try {
          // 带 API Key 头时走 Key 鉴权并叠加 Key 作用域；否则走浏览器会话。
          // 范围外的附件统一按 404 处理，避免跨邮箱枚举。
          let userId: string
          let scopeOptions: { mailboxKind?: 'agent'; mailboxId?: string } = {}
          if (hasApiKeyHeader(request)) {
            const auth = await authenticateApiKey(request)
            userId = auth.user.id
            scopeOptions = {
              ...(auth.mailboxId ? { mailboxId: auth.mailboxId } : {}),
              ...(auth.scope === 'agent'
                ? { mailboxKind: 'agent' as const }
                : {}),
            }
          } else {
            const user = await requireVerifiedUser()
            userId = user.id
          }
          const url = await resolveAttachmentDownload(
            userId,
            params.attachmentId,
            scopeOptions,
          )
          return new Response(null, {
            status: 302,
            headers: {
              location: url,
              'cache-control': 'private, no-store',
              // 预签名 URL 不能经 Referer 外泄
              'referrer-policy': 'no-referrer',
            },
          })
        } catch (error) {
          return apiErrorResponse(error)
        }
      },
    },
  },
})
