import { createFileRoute } from '@tanstack/react-router'
import { inArray, sql } from 'drizzle-orm'

import { db } from '#/db/client'
import { appMeta } from '#/db/schema'
import { isSseEnabled } from '#/server/events/config'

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

        const keys = [
          'sweep:last_started_at',
          'sweep:last_success_at',
          'sweep:last_duration_ms',
        ]
        const metaRows = dbOk
          ? await db
              .select({ key: appMeta.key, value: appMeta.value })
              .from(appMeta)
              .where(inArray(appMeta.key, keys))
              .catch(() => [])
          : []
        const meta = new Map(metaRows.map((row) => [row.key, row.value]))
        const lastSweepAt = meta.get('sweep:last_started_at') ?? null
        const lastSuccessAt = meta.get('sweep:last_success_at') ?? null
        const lastDurationMs = meta.get('sweep:last_duration_ms') ?? null

        return Response.json(
          {
            ok: dbOk,
            db: dbOk ? 'up' : 'down',
            uptimeSeconds: Math.round(process.uptime()),
            lastSweepAt: lastSweepAt ? Number(lastSweepAt) : null,
            lastSweepSuccessAt: lastSuccessAt ? Number(lastSuccessAt) : null,
            lastSweepDurationMs: lastDurationMs ? Number(lastDurationMs) : null,
            sse: isSseEnabled() ? 'enabled' : 'disabled',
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
