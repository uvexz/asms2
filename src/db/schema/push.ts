import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { user } from './auth'

/**
 * 用户通过 pushoo 配置的附加推送通道（Bark / 飞书 / 钉钉 / Server 酱等）。
 *
 * token 可能包含 Webhook 地址、Bot Token 或第三方 SendKey，一律只存
 * AES-256-GCM 密文，接口只回末四位；每个通道独立开关与推送范围。
 */
export const pushChannel = sqliteTable(
  'push_channel',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** pushoo 通道名，如 bark / feishu / dingtalk / webhook */
    channel: text('channel').notNull(),
    tokenEnc: text('token_enc').notNull(),
    tokenLast4: text('token_last4').notNull(),
    /** 用户自定义备注（可选），便于区分同类型的多个通道 */
    label: text('label'),
    /** 创建时的界面语言，用于主动推送选语言 */
    locale: text('locale'),
    notifyEnabled: integer('notify_enabled', { mode: 'boolean' })
      .notNull()
      .default(true),
    /** 推送范围：全部 / 仅别名邮箱 / 仅主邮箱 */
    notifyScope: text('notify_scope', {
      enum: ['all', 'temp', 'permanent'],
    })
      .notNull()
      .default('all'),
    lastNotifiedAt: integer('last_notified_at', { mode: 'timestamp' }),
    lastError: text('last_error'),
    lastErrorAt: integer('last_error_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
  },
  (table) => [index('push_channel_user_idx').on(table.userId)],
)
