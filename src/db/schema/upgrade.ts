import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import { user } from './auth'
import { userLevel } from './level'

/**
 * 升级码：管理员创建，用户在个人设置页填入后升到指定等级。
 *
 * 约束（server 层保证，表上只有唯一索引兜底）：
 *   - `maxUses` 为 null 表示不限次数；否则 `usedCount` 达到上限即失效；
 *   - `startsAt` / `endsAt` 构成可用时间窗，null 表示该侧不限制；
 *   - 同一用户对同一升级码只能兑换一次（靠 redemption 表的唯一索引）；
 *   - 目标等级必须高于用户当前等级，兑换不会造成降级。
 *
 * 码本身以明文存储：它是要被管理员复制分发的凭证，不是账号密钥；
 * 防爆破靠 80bit 熵 + 兑换接口限流，而不是靠哈希。
 */
export const levelUpgradeCode = sqliteTable(
  'level_upgrade_code',
  {
    id: text('id').primaryKey(),
    /** 归一化后的大写字母数字串，不含分隔符；展示时再分段 */
    code: text('code').notNull(),
    /** 兑换后升到的等级 */
    levelId: text('level_id')
      .notNull()
      .references(() => userLevel.id),
    /** 管理员备注，仅后台可见 */
    note: text('note'),

    /** 最大可兑换次数；null = 不限 */
    maxUses: integer('max_uses'),
    /** 已兑换次数，由兑换流程条件更新递增 */
    usedCount: integer('used_count').notNull().default(0),
    /** 生效时间；null = 立即可用 */
    startsAt: integer('starts_at', { mode: 'timestamp' }),
    /** 失效时间；null = 长期有效 */
    endsAt: integer('ends_at', { mode: 'timestamp' }),
    /** 停用开关；停用后即便在时间窗内也不可兑换 */
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),

    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
  },
  (table) => [
    uniqueIndex('level_upgrade_code_code_unique').on(table.code),
    index('level_upgrade_code_level_idx').on(table.levelId),
  ],
)

/**
 * 升级码兑换记录：既是「每人每码一次」的判定依据，也是升级来源台账。
 *
 * 删除升级码时必须显式删除对应记录（不依赖 ON DELETE CASCADE）。
 */
export const levelUpgradeRedemption = sqliteTable(
  'level_upgrade_redemption',
  {
    id: text('id').primaryKey(),
    codeId: text('code_id')
      .notNull()
      .references(() => levelUpgradeCode.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    /** 兑换前的等级；null 表示当时跟随默认等级 */
    fromLevelId: text('from_level_id'),
    /** 兑换后的等级 */
    toLevelId: text('to_level_id').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
  },
  (table) => [
    uniqueIndex('level_upgrade_redemption_once_idx').on(
      table.codeId,
      table.userId,
    ),
    index('level_upgrade_redemption_user_idx').on(table.userId),
  ],
)
