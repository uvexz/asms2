import { createServerFn } from '@tanstack/react-start'
import { and, eq, ne, sql } from 'drizzle-orm'
import { db } from '#/db/client'
import {
  mailbox,
  message,
  providerConfig,
  user,
  webhookEvent,
} from '#/db/schema'
import { getSiteSettings } from '#/server/settings'
import { requireAdmin } from '#/server/auth/guards'
import { attempt } from '#/server/errors'

export const adminOverviewFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      await requireAdmin()
      const [users, boxes, mails, sends] = await Promise.all([
        db.select({ count: sql<number>`count(*)` }).from(user),
        db
          .select({ count: sql<number>`count(*)` })
          .from(mailbox)
          .where(ne(mailbox.status, 'deleted')),
        db.select({ count: sql<number>`count(*)` }).from(message),
        db
          .select({ count: sql<number>`count(*)` })
          .from(message)
          .where(eq(message.direction, 'outbound')),
      ])
      const failedHooks = await db
        .select({ count: sql<number>`count(*)` })
        .from(webhookEvent)
        .where(eq(webhookEvent.status, 'failed'))

      return {
        users: Number(users[0]?.count ?? 0),
        mailboxes: Number(boxes[0]?.count ?? 0),
        messages: Number(mails[0]?.count ?? 0),
        outbound: Number(sends[0]?.count ?? 0),
        failedWebhooks: Number(failedHooks[0]?.count ?? 0),
      }
    }),
)

const TREND_DAYS = 14

/** 站点时区相对 UTC 的当前偏移（秒），用于按本地日期分桶 */
function tzOffsetSeconds(timezone: string): number {
  try {
    const now = new Date()
    const local = new Date(now.toLocaleString('en-US', { timeZone: timezone }))
    const utc = new Date(now.toLocaleString('en-US', { timeZone: 'UTC' }))
    return Math.round((local.getTime() - utc.getTime()) / 1000)
  } catch {
    return 0
  }
}

export const adminTrendsFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      await requireAdmin()
      const settings = await getSiteSettings()
      const offset = tzOffsetSeconds(settings.timezone)
      const since = Math.floor(Date.now() / 1000) - TREND_DAYS * 86400
      const day = sql<string>`date(coalesce(${message.receivedAt}, ${message.createdAt}) + ${offset}, 'unixepoch')`
      const [daily, providers] = await Promise.all([
        db
          .select({
            day,
            inbound: sql<number>`sum(case when ${message.direction} = 'inbound' then 1 else 0 end)`,
            outbound: sql<number>`sum(case when ${message.direction} = 'outbound' then 1 else 0 end)`,
            complained: sql<number>`sum(case when ${message.status} = 'complained' then 1 else 0 end)`,
          })
          .from(message)
          .where(
            sql`coalesce(${message.receivedAt}, ${message.createdAt}) >= ${since}`,
          )
          .groupBy(day),
        db
          .select({
            label: providerConfig.label,
            sent: sql<number>`count(*)`,
            failed: sql<number>`sum(case when ${message.status} in ('bounced','failed','suppressed') then 1 else 0 end)`,
          })
          .from(message)
          .innerJoin(
            providerConfig,
            eq(providerConfig.id, message.providerConfigId),
          )
          .where(
            and(
              eq(message.direction, 'outbound'),
              sql`${message.createdAt} >= ${since}`,
            ),
          )
          .groupBy(providerConfig.id),
      ])

      // 补齐没有数据的日期
      const byDay = new Map(daily.map((r) => [r.day, r]))
      const days = Array.from({ length: TREND_DAYS }, (_, i) => {
        const key = new Date((since + (i + 1) * 86400 + offset) * 1000)
          .toISOString()
          .slice(0, 10)
        const r = byDay.get(key)
        return {
          day: key,
          inbound: Number(r?.inbound ?? 0),
          outbound: Number(r?.outbound ?? 0),
          complained: Number(r?.complained ?? 0),
        }
      })
      return {
        days,
        providers: providers.map((p) => ({
          label: p.label,
          sent: Number(p.sent),
          failed: Number(p.failed),
          failRate: Number(p.sent) ? Number(p.failed) / Number(p.sent) : 0,
        })),
      }
    }),
)
