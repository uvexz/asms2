import { createFileRoute } from '@tanstack/react-router'

import {
  authenticateApiKey,
  assertApiKeyMailboxScope,
} from '#/server/auth/api-key'
import { AppError } from '#/server/errors'
import { getMailboxOrThrow } from '#/server/mail/mailbox'
import { getMessage, listMessages, updateMessage } from '#/server/mail/message'
import {
  apiErrorResponse,
  apiMessagesQuerySchema,
  apiUpdateMessageSchema,
  parseJsonBody,
  parseSchema,
} from '#/server/mail/validation'

export const Route = createFileRoute('/api/v1/messages')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const auth = await authenticateApiKey(request)
          const { user, mailboxId: scoped } = auth
          const url = new URL(request.url)
          const query = parseSchema(
            apiMessagesQuerySchema,
            Object.fromEntries(url.searchParams),
          )
          const { id } = query

          if (id) {
            const detail = await getMessage(user.id, id)
            // Key 绑定到单个邮箱时，详情也必须在作用域内，不能靠猜 ID 越权读取
            assertApiKeyMailboxScope(auth, {
              id: detail.mailboxId,
              kind: detail.mailboxKind,
            })
            return Response.json({ ok: true, data: detail })
          }

          if (query.mailboxId) {
            if (scoped && scoped !== query.mailboxId) {
              throw new AppError(
                'forbidden',
                '该 API Key 无权访问此邮箱的邮件',
                403,
              )
            }
            // 显式指定了非 Agent 邮箱的 mailboxId 时直接 403，而不是静默返回空列表
            if (auth.scope === 'agent') {
              const box = await getMailboxOrThrow(user.id, query.mailboxId)
              assertApiKeyMailboxScope(auth, { id: box.id, kind: box.kind })
            }
          }

          const result = await listMessages(user.id, {
            mailboxId: scoped ?? query.mailboxId,
            mailboxKind: auth.scope === 'agent' ? 'agent' : undefined,
            after: query.after,
            folder: query.folder,
            q: query.q,
            cursor: query.cursor,
            limit: query.limit,
          })
          return Response.json({ ok: true, data: result })
        } catch (error) {
          return apiErrorResponse(error)
        }
      },
      PATCH: async ({ request }) => {
        try {
          const auth = await authenticateApiKey(request)
          const body = await parseJsonBody(request, apiUpdateMessageSchema)
          const detail = await getMessage(auth.user.id, body.id)
          assertApiKeyMailboxScope(auth, {
            id: detail.mailboxId,
            kind: detail.mailboxKind,
          })
          const result = await updateMessage(auth.user.id, body.id, {
            isRead: body.isRead,
          })
          return Response.json({
            ok: true,
            data: {
              id: body.id,
              isRead: body.isRead,
              mailboxId: result.mailboxId,
              unreadCount: result.unreadCount,
            },
          })
        } catch (error) {
          return apiErrorResponse(error)
        }
      },
    },
  },
})
