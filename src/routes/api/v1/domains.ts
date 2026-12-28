import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { authenticateApiKey } from '#/server/auth/api-key'
import { AppError } from '#/server/errors'
import { listSelectableDomains } from '#/server/mail/mailbox'
import { getSiteSettings } from '#/server/settings'
import { apiErrorResponse, parseSchema } from '#/server/mail/validation'

const kindSchema = z.enum(['permanent', 'temp', 'agent']).default('agent')

export const Route = createFileRoute('/api/v1/domains')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const auth = await authenticateApiKey(request)
          const rawKind = new URL(request.url).searchParams.get('kind')
          const kind = parseSchema(kindSchema, rawKind || undefined)
          if (auth.scope === 'agent' && kind !== 'agent') {
            throw new AppError(
              'forbidden',
              'Agent 专用 API Key 只能查询 Agent 邮箱可用域名',
              403,
            )
          }
          const [rows, settings] = await Promise.all([
            listSelectableDomains(kind, auth.user.id),
            getSiteSettings(),
          ])
          return Response.json({
            ok: true,
            data: {
              allowUserDomainChoice: settings.allowUserDomainChoice,
              items: rows.map((row) => ({
                id: row.id,
                hostname: row.hostname,
                isDefault:
                  kind === 'temp' ? row.isDefaultTemp : row.isDefaultPermanent,
              })),
            },
          })
        } catch (error) {
          return apiErrorResponse(error)
        }
      },
    },
  },
})
