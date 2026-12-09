import { createFileRoute } from '@tanstack/react-router'

import { requireVerifiedUser } from '#/server/auth/guards'
import { resolveAttachmentDownload } from '#/server/mail/attachment-download'
import { apiErrorResponse } from '#/server/mail/validation'

export const Route = createFileRoute('/api/attachments/$attachmentId')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        try {
          const user = await requireVerifiedUser()
          const url = await resolveAttachmentDownload(
            user.id,
            params.attachmentId,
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
