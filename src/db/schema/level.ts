import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'

/**
 * 用户等级：把配额与能力从「逐用户手配」升级为「按等级批量管理」。
 *
 * 能力解析优先级：用户个人覆盖值 > 等级值 > 代码内默认值。
 * 配额、前缀最短长度、发件与附件权限一律以等级为准；前缀最长固定 32 位。
 * 白名单 JSON 存域名 id（domain.id）；null / 空数组表示不限制域名。
 * 删除等级时 user.level_id 置空，用户回落到默认等级，不会被连带删除。
 */
export const userLevel = sqliteTable(
  'user_level',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),

    /** 主邮箱数量上限 */
    permanentMailboxLimit: integer('permanent_mailbox_limit')
      .notNull()
      .default(5),
    /** 别名邮箱每小时创建数上限（沿用原有小时桶限流语义） */
    tempCreatePerHour: integer('temp_create_per_hour').notNull().default(20),
    /** Agent 邮箱每小时创建数上限（小时桶限流，删除邮箱不归还当小时次数） */
    agentCreatePerHour: integer('agent_create_per_hour').notNull().default(10),
    /** 每日发件上限 */
    dailySendLimit: integer('daily_send_limit').notNull().default(5),
    /** 主邮箱前缀最短长度 */
    permanentPrefixMin: integer('permanent_prefix_min').notNull().default(3),
    /** 别名邮箱前缀最短长度 */
    tempPrefixMin: integer('temp_prefix_min').notNull().default(8),
    /**
     * @deprecated 前缀最长长度固定为 32（PREFIX_MAX_LENGTH），不再按等级配置。
     * 保留列避免 SQLite 破坏性迁移。
     */
    prefixMax: integer('prefix_max').notNull().default(32),
    /**
     * @deprecated 发件改为等级开关 allow_send，不再按注册时长冷却。
     * 保留列避免 SQLite 破坏性迁移。
     */
    newAccountSendCooldownHours: integer('new_account_send_cooldown_hours')
      .notNull()
      .default(24),
    /** 是否允许该等级发信；别名邮箱仍受站点 allowTempSend 限制 */
    allowSend: integer('allow_send', { mode: 'boolean' })
      .notNull()
      .default(true),
    /** 是否允许发送附件（与接收附件 allowAttachments 分开控制） */
    allowSendAttachments: integer('allow_send_attachments', { mode: 'boolean' })
      .notNull()
      .default(true),
    /** 允许创建主邮箱的域名 id 列表；null / 空 = 不限制 */
    permanentDomainIdsJson: text('permanent_domain_ids_json'),
    /** 允许创建别名邮箱的域名 id 列表；null / 空 = 不限制 */
    tempDomainIdsJson: text('temp_domain_ids_json'),
    /** 允许创建 Agent 邮箱的域名 id 列表；null / 空 = 不限制 */
    agentDomainIdsJson: text('agent_domain_ids_json'),
    /** 是否支持接收附件（收件时附件元数据是否落库） */
    allowAttachments: integer('allow_attachments', { mode: 'boolean' })
      .notNull()
      .default(true),

    /** 是否为注册默认等级；写入时由 server 层保证全表唯一 */
    isDefault: integer('is_default', { mode: 'boolean' })
      .notNull()
      .default(false),
    /** 升序排列，数值越大等级越高；用于升级路径提示 */
    sortOrder: integer('sort_order').notNull().default(0),
    /** 升级引导文案，额度用尽时展示给用户 */
    upgradeHint: text('upgrade_hint'),

    /**
     * 自动升级目标等级；null = 不自动升级。
     * 必须指向 sortOrder 严格更大的等级（server 层校验），否则 A→B→A 会形成循环。
     */
    autoUpgradeLevelId: text('auto_upgrade_level_id').references(
      (): AnySQLiteColumn => userLevel.id,
      { onDelete: 'set null' },
    ),
    /**
     * 在当前等级停留多少天后自动升级到 autoUpgradeLevelId。
     * null / 0 = 关闭；启用时必须 >= 1。
     */
    autoUpgradeAfterDays: integer('auto_upgrade_after_days'),

    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
  },
  (table) => [
    uniqueIndex('user_level_name_unique').on(table.name),
    index('user_level_default_idx').on(table.isDefault),
    index('user_level_sort_idx').on(table.sortOrder),
    index('user_level_auto_upgrade_idx').on(table.autoUpgradeLevelId),
  ],
)
