import { createFileRoute } from '@tanstack/react-router'

import { safeEqual } from '#/server/crypto/secret-box'
import {
  acquireSweepLease,
  releaseSweepLease,
  sweep,
} from '#/server/jobs/sweep'

export const Route = createFileRoute('/api/cron/sweep')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.CRON_SECRET ?? ''
        const header = request.headers.get('authorization') ?? ''
        const token = header.replace(/^Bearer\s+/i, '')
        if (!secret || !safeEqual(token, secret)) {
          return new Response('unauthorized', { status: 401 })
        }

        // 5 分钟租约：sweep 处理积压时可能超过 1 分钟，短租约会让其他实例
        // 中途接管；释放带 owner token，过期后接管也不会误清。
        const lease = await acquireSweepLease(5 * 60_000)
        if (!lease) {
          return Response.json({ ok: true, skipped: 'already_running' })
        }
        try {
          const stats = await sweep()
          return Response.json({ ok: true, stats })
        } finally {
          await releaseSweepLease(lease).catch(() => undefined)
        }
      },
      GET: async () =>
        new Response(null, { status: 405, headers: { allow: 'POST' } }),
    },
  },
})
