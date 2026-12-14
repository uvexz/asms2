import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { user } from './auth'

/**
 * 用户级反垃圾过滤配置（每用户一行）。
 *
 * 用户自带一个 OpenAI 兼容的"决策模型"（baseUrl + API Key + model），
 * 收件时由该模型判定是否为垃圾邮件；命中后按 action 处理：
 * - spam    ：移入垃圾箱（spam）
 * - trash   ：移入回收站
 * - archive ：直接归档
 * - reject  ：拒收（本站无法真正退信，只在 unrouted_message 留墓碑）
 *
 * API Key 只存 AES-256-GCM 密文与末四位，接口永不回显明文。
 */
export const spamFilter = sqliteTable('spam_filter', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  /** OpenAI 兼容 API 的根地址，如 https://api.openai.com/v1 */
  baseUrl: text('base_url'),
  apiKeyEnc: text('api_key_enc'),
  apiKeyLast4: text('api_key_last4'),
  /** 决策模型名，如 gpt-4o-mini / qwen-plus */
  model: text('model'),
  action: text('action', {
    enum: ['spam', 'trash', 'archive', 'reject'],
  })
    .notNull()
    .default('spam'),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .default(sql`(unixepoch())`)
    .notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .default(sql`(unixepoch())`)
    .notNull(),
})
