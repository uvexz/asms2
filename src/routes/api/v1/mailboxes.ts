import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import {
  authenticateApiKey,
  assertApiKeyCanCreateMailbox,
  assertApiKeyMailboxScope,
} from '#/server/auth/api-key'
import { AppError } from '#/server/errors'
import {
  createAgentMailbox,
  createMailbox,
  getMailboxOrThrow,
  getMailboxView,
  listMailboxesPage,
  removeMailbox,
} from '#/server/mail/mailbox'
import {
  apiCreateMailboxSchema,
  apiErrorResponse,
  parseJsonBody,
  parseSchema,
} from '#/server/mail/validation'

const listKindSchema = z.enum(['permanent', 'temp', 'agent']).optional()

export const Route = createFileRoute('/api/v1/mailboxes')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const auth = await authenticateApiKey(request)
          const { user, mailboxId: scoped } = auth
          const url = new URL(request.url)
          const offset = Number(url.searchParams.get('offset') ?? 0)
          const queryKind = parseSchema(
            listKindSchema,
            url.searchParams.get('kind') || undefined,
          )
          // Agent 专用 Key 强制只列 Agent 邮箱；普通 Key 可按 kind 过滤
          const kindFilter = auth.scope === 'agent' ? 'agent' : queryKind

          const cursor = url.searchParams.get('cursor')?.trim() || undefined
          const rawLimit = url.searchParams.get('limit')
          const limit = rawLimit
            ? parseSchema(z.coerce.number().int().min(1).max(200), rawLimit)
            : undefined

          // Key 绑定单邮箱时直接按 id 查，不能先分页再过滤：
          // 绑定邮箱不在当前页时会返回空列表。
          // 分页时优先使用 cursor（keyset）；offset 仅为向后兼容保留，nextCursor 为附加顶层字段。
          if (scoped) {
            const single = await getMailboxView(user.id, scoped).then(
              (item) => {
                assertApiKeyMailboxScope(auth, {
                  id: item.id,
                  kind: item.kind,
                })
                return item
              },
            )
            return Response.json({
              ok: true,
              data: [single],
              nextCursor: null,
            })
          }

          const page = await listMailboxesPage(user.id, {
            ...(cursor ? { cursor } : {}),
            ...(limit !== undefined ? { limit } : {}),
            offset:
              Number.isSafeInteger(offset) && offset > 0
                ? Math.min(offset, 100_000)
                : 0,
            kind: kindFilter,
          })
          return Response.json({
            ok: true,
            data: page.items,
            nextCursor: page.nextCursor,
          })
        } catch (error) {
          return apiErrorResponse(error)
        }
      },
      POST: async ({ request }) => {
        try {
          const auth = await authenticateApiKey(request)
          const { user } = auth
          // 绑定单邮箱的 Key 一律禁止新建，先拦再解析请求体
          if (auth.mailboxId) {
            assertApiKeyCanCreateMailbox(auth, 'permanent')
          }
          const body = await parseJsonBody(request, apiCreateMailboxSchema)
          assertApiKeyCanCreateMailbox(auth, body.kind)

          if (body.kind === 'agent') {
            const row = await createAgentMailbox(user.id, {
              localPart: body.localPart,
              domainId: body.domainId,
              domain: body.domain,
              displayName: body.displayName,
            })
            return Response.json({ ok: true, data: row }, { status: 201 })
          }

          const row = await createMailbox(user.id, {
            kind: body.kind,
            localPart: body.localPart!,
            domainId: body.domainId,
            displayName: body.displayName,
            mailboxLimit: user.mailboxLimit,
            allowReserved: user.role === 'admin',
          })
          return Response.json({ ok: true, data: row }, { status: 201 })
        } catch (error) {
          return apiErrorResponse(error)
        }
      },
      DELETE: async ({ request }) => {
        try {
          const auth = await authenticateApiKey(request)
          const id = new URL(request.url).searchParams.get('id')?.trim()
          if (!id) {
            throw new AppError(
              'validation_failed',
              '删除邮箱需要 query 参数 id',
            )
          }
          const box = await getMailboxOrThrow(auth.user.id, id, {
            allowExpired: true,
            allowDisabled: true,
          })
          assertApiKeyMailboxScope(auth, { id: box.id, kind: box.kind })
          const result = await removeMailbox(auth.user.id, id, box)
          return Response.json({ ok: true, data: result })
        } catch (error) {
          return apiErrorResponse(error)
        }
      },
    },
  },
})
