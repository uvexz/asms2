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

          let mailboxChecked = false
          if (query.mailboxId) {
            if (scoped && scoped !== query.mailboxId) {
              throw new AppError(
                'forbidden',
                '该 API Key 无权访问此邮箱的邮件',
                403,
              )
            }
            // 显式指定了非 Agent 邮箱的 mailboxId 时直接 403，而不是静默返回空列表；
            // 校验过后把 mailboxChecked 传给列表，空收件箱不再二次查询邮箱归属。
            if (auth.scope === 'agent') {
              const box = await getMailboxOrThrow(user.id, query.mailboxId)
              assertApiKeyMailboxScope(auth, { id: box.id, kind: box.kind })
              mailboxChecked = true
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
            mailboxChecked,
            // Agent 轮询默认走扁平索引分页（O(limit)），调用方可用 view=thread 显式按会话折叠
            view: query.view ?? (auth.scope === 'agent' ? 'flat' : 'thread'),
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
          // 作用域直接下推到 UPDATE 的 WHERE 中，不再先用 getMessage 拉整封正文做校验
          const result = await updateMessage(
            auth.user.id,
            body.id,
            { isRead: body.isRead },
            {
              ...(auth.mailboxId ? { mailboxId: auth.mailboxId } : {}),
              ...(auth.scope === 'agent'
                ? { mailboxKind: 'agent' as const }
                : {}),
            },
          )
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
