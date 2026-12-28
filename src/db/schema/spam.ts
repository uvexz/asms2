import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core'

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

/**
 * 决策模型处理记录：收件链路中每次调用反垃圾决策模型的结果。
 *
 * - outcome='ham'       模型判定为正常邮件，未做处理
 * - outcome='spam' 等    命中垃圾邮件，按当时配置的动作处理
 * - outcome='error'      模型请求失败（超时/网络/响应格式错误等），已按放行处理
 *
 * 仅保留最近 30 天，由 sweep 清理；`userId` 不设外键，账号注销时由
 * `purgeUserAccount` 显式删除（项目不依赖级联删除）。
 */
export const spamDecision = sqliteTable(
  'spam_decision',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    fromAddress: text('from_address').notNull(),
    subject: text('subject'),
    model: text('model'),
    /** 模型返回的垃圾邮件概率；请求失败时为 null */
    probability: real('probability'),
    outcome: text('outcome', {
      enum: ['ham', 'spam', 'trash', 'archive', 'reject', 'error'],
    }).notNull(),
    /** 失败原因（已脱敏，不存上游响应体） */
    error: text('error'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
  },
  (table) => [
    index('spam_decision_user_created_idx').on(
      table.userId,
      table.createdAt,
      table.id,
    ),
    // sweep 按时间清理过期记录
    index('spam_decision_created_idx').on(table.createdAt),
  ],
)
