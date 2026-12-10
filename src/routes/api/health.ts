import { createFileRoute } from '@tanstack/react-router'
import { sql } from 'drizzle-orm'

import { db } from '#/db/client'
import { getSseConnectionStats } from '#/server/events/bus'
import { isSseEnabled } from '#/server/events/config'
import { getMeta } from '#/server/settings'

/**
 * 公开健康检查：只看进程与数据库是否可用，以及最后一次 sweep 的时间。
 * 不返回配置、密钥、队列明细；这些只在管理后台看。
 */
export const Route = createFileRoute('/api/health')({
  server: {
    handlers: {
      GET: async () => {
        let dbOk = true
        try {
          await db.run(sql`select 1`)
        } catch {
          dbOk = false
        }

        const [lastSweepAt, lastSuccessAt, lastDurationMs, lastStats] = dbOk
          ? await Promise.all([
              getMeta('sweep:last_started_at'),
              getMeta('sweep:last_success_at'),
              getMeta('sweep:last_duration_ms'),
              getMeta('sweep:last_stats'),
            ]).catch(() => [null, null, null, null])
          : [null, null, null, null]

        return Response.json(
          {
            ok: dbOk,
            db: dbOk ? 'up' : 'down',
            uptimeSeconds: Math.round(process.uptime()),
            lastSweepAt: lastSweepAt ? Number(lastSweepAt) : null,
            lastSweepSuccessAt: lastSuccessAt ? Number(lastSuccessAt) : null,
            lastSweepDurationMs: lastDurationMs ? Number(lastDurationMs) : null,
            lastSweepStats: parseStats(lastStats),
            sse: isSseEnabled() ? 'enabled' : 'disabled',
            sseConnections: getSseConnectionStats(),
          },
          {
            status: dbOk ? 200 : 503,
            headers: { 'cache-control': 'no-store' },
          },
        )
      },
    },
  },
})

function parseStats(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}
