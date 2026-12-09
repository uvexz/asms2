import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import { user } from './auth'

/**
 * 用户级发件人黑名单（账号级，对该用户的所有邮箱生效）。
 *
 * - kind='address'：value 是完整发件地址（小写）
 * - kind='domain' ：value 是纯域名（小写、不含 @），同时匹配其子域名
 * - kind='pattern'：value 是含 * 的通配串（小写），匹配整个发件地址
 *
 * 收件无法拒收（服务商已投递），命中黑名单的邮件在 ingest 阶段直接丢弃，
 * 只在 unrouted_message 留一条 reason='blocked' 的墓碑。
 */
export const blockEntry = sqliteTable(
  'block_entry',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['address', 'domain', 'pattern'] }).notNull(),
    /** 已归一化：地址全小写；域名全小写且不含 @ */
    value: text('value').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
  },
  (table) => [
    // 同一用户同一条规则只能存在一次；收件校验也走这个索引
    uniqueIndex('block_entry_user_kind_value_idx').on(
      table.userId,
      table.kind,
      table.value,
    ),
    index('block_entry_user_created_idx').on(table.userId, table.createdAt),
  ],
)

/**
 * 用户级收件规则：发件人命中（三种匹配方式同黑名单）且主题包含关键字（可选）时，
 * 在入库时直接决定落点 / 标记。
 */
export const inboundRule = sqliteTable(
  'inbound_rule',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    matchKind: text('match_kind', {
      enum: ['address', 'domain', 'pattern'],
    }).notNull(),
    /** 已归一化，规则同 block_entry.value */
    matchValue: text('match_value').notNull(),
    /** 主题包含（不区分大小写）；null 表示不限 */
    subjectContains: text('subject_contains'),
    action: text('action', {
      enum: ['archive', 'star', 'mark_read', 'trash'],
    }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
  },
  (table) => [
    index('inbound_rule_user_created_idx').on(table.userId, table.createdAt),
  ],
)
