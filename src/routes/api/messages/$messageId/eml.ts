import { createFileRoute } from '@tanstack/react-router'

import { requireVerifiedUser } from '#/server/auth/guards'
import { contentDisposition } from '#/server/mail/attachment-download'
import { buildEml } from '#/server/mail/export'
import { apiErrorResponse } from '#/server/mail/validation'

export const Route = createFileRoute('/api/messages/$messageId/eml')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        try {
          const user = await requireVerifiedUser()
          const result = await buildEml(user.id, params.messageId)
          return new Response(result.content, {
            headers: {
              'content-type': 'message/rfc822; charset=utf-8',
              'content-disposition': contentDisposition(result.filename),
              'cache-control': 'private, no-store',
            },
          })
        } catch (error) {
          return apiErrorResponse(error)
        }
      },
    },
  },
})
