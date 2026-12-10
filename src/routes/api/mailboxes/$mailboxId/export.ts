import { createFileRoute } from '@tanstack/react-router'

import { requireVerifiedUser } from '#/server/auth/guards'
import { contentDisposition } from '#/server/mail/attachment-download'
import { buildMbox } from '#/server/mail/export'
import { apiErrorResponse } from '#/server/mail/validation'
import { AppError } from '#/server/errors'

const EXPORT_FOLDERS = new Set(['all', 'inbox', 'sent', 'spam', 'archive'])

export const Route = createFileRoute('/api/mailboxes/$mailboxId/export')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const user = await requireVerifiedUser()
          const url = new URL(request.url)
          const format = url.searchParams.get('format') ?? 'mbox'
          if (format !== 'mbox') {
            throw new AppError('validation_failed', '仅支持 mbox 格式')
          }
          const folder = url.searchParams.get('folder') ?? 'all'
          if (!EXPORT_FOLDERS.has(folder)) {
            throw new AppError('validation_failed', '不支持的文件夹')
          }

          const result = await buildMbox(user.id, params.mailboxId, folder)
          return new Response(result.content, {
            headers: {
              'content-type': 'application/mbox; charset=utf-8',
              'content-disposition': contentDisposition(result.filename),
              'cache-control': 'private, no-store',
              'x-asms2-export-count': String(result.count),
              'x-asms2-export-omitted-attachments': String(
                result.omittedAttachments,
              ),
            },
          })
        } catch (error) {
          return apiErrorResponse(error)
        }
      },
    },
  },
})
