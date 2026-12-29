import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * 单行站点配置：id 恒为 'default'。
 * 用 typed 列而不是 KV，管理面板表单与类型一一对应；零散扩展放 extraJson。
 */
export const siteSettings = sqliteTable('site_settings', {
  id: text('id').primaryKey().default('default'),

  siteName: text('site_name').notNull().default('asms2'),
  siteDescription: text('site_description')
    .notNull()
    .default('A Simple Mail Server'),
  logoUrl: text('logo_url'),
  faviconUrl: text('favicon_url'),
  siteUrl: text('site_url'),
  contactEmail: text('contact_email'),
  icpRecord: text('icp_record'),
  footerText: text('footer_text'),
  /** 全站 Markdown 公告；空串表示关闭，在邮箱未选邮件时展示 */
  announcementMarkdown: text('announcement_markdown').notNull().default(''),

  registrationEnabled: integer('registration_enabled', { mode: 'boolean' })
    .notNull()
    .default(true),
  emailVerificationRequired: integer('email_verification_required', {
    mode: 'boolean',
  })
    .notNull()
    .default(false),
  /** 注册 / 密码登录 / 找回密码 / 重发验证邮件前要求浏览器完成工作量证明 */
  captchaEnabled: integer('captcha_enabled', { mode: 'boolean' })
    .notNull()
    .default(true),
  /**
   * 邮箱密码注册的域名白名单开关。开启后只有命中白名单的邮箱可以注册；
   * 关闭时不限制后缀。空列表 + 开启 = 拒绝所有注册（fail closed）。
   */
  emailDomainWhitelistEnabled: integer('email_domain_whitelist_enabled', {
    mode: 'boolean',
  })
    .notNull()
    .default(false),
  /** 允许注册的邮箱域名，JSON 字符串数组；元素已归一为小写且不含 @ */
  emailDomainWhitelistJson: text('email_domain_whitelist_json'),

  /**
   * @deprecated 配额已全部迁到 user_level（等级为准），此列不再参与能力解析。
   * 保留列避免 SQLite 破坏性迁移。
   */
  defaultMailboxLimit: integer('default_mailbox_limit').notNull().default(5),
  /** @deprecated 见 defaultMailboxLimit：配额以等级为准 */
  defaultDailySendLimit: integer('default_daily_send_limit')
    .notNull()
    .default(5),
  /** @deprecated 见 defaultMailboxLimit：别名邮箱每小时创建数以等级为准 */
  defaultTempCreatePerHour: integer('default_temp_create_per_hour')
    .notNull()
    .default(20),
  /** @deprecated 新账号发信冷却已迁到 user_level（等级为准） */
  newAccountSendCooldownHours: integer('new_account_send_cooldown_hours')
    .notNull()
    .default(24),

  /** @deprecated 主邮箱前缀最短长度已迁到 user_level（等级为准） */
  permanentPrefixMin: integer('permanent_prefix_min').notNull().default(3),
  /** @deprecated 别名邮箱前缀最短长度已迁到 user_level（等级为准） */
  tempPrefixMin: integer('temp_prefix_min').notNull().default(8),
  /** @deprecated 前缀最长长度已迁到 user_level（等级为准） */
  prefixMax: integer('prefix_max').notNull().default(32),

  tempTtlMinutes: integer('temp_ttl_minutes').notNull().default(60),
  tempGraceMinutes: integer('temp_grace_minutes').notNull().default(60),
  tempCooldownHours: integer('temp_cooldown_hours').notNull().default(24),
  permanentCooldownDays: integer('permanent_cooldown_days')
    .notNull()
    .default(30),

  allowTempSend: integer('allow_temp_send', { mode: 'boolean' })
    .notNull()
    .default(false),
  allowUserDomainChoice: integer('allow_user_domain_choice', {
    mode: 'boolean',
  })
    .notNull()
    .default(true),
  /** @deprecated 从未实现管理员读信；保留列避免 SQLite 破坏性迁移。 */
  adminCanReadMail: integer('admin_can_read_mail', { mode: 'boolean' })
    .notNull()
    .default(false),

  trashRetentionDays: integer('trash_retention_days').notNull().default(30),
  orphanRetentionDays: integer('orphan_retention_days').notNull().default(7),
  /** 已删除邮箱的邮件与墓碑保留天数；实际清理还会等待地址冷却期结束 */
  deletedMailboxRetentionDays: integer('deleted_mailbox_retention_days')
    .notNull()
    .default(30),
  timezone: text('timezone').notNull().default('Asia/Shanghai'),

  reservedWordsJson: text('reserved_words_json'),
  extraJson: text('extra_json'),

  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .default(sql`(unixepoch())`)
    .notNull(),
  updatedBy: text('updated_by'),
})

/**
 * 第三方登录配置；保存后需要重建 Better Auth 实例。
 * `kind` 是登录方式类型（email/google/github/oidc/passkey）；
 * `providerId` 是运行时唯一 ID，也是回调地址段 /api/auth/callback/{providerId}。
 * 通用 OIDC 可以有多条，各自使用自定义 providerId。
 */
export const authProvider = sqliteTable('auth_provider', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull().default('oidc'),
  providerId: text('provider_id').notNull().unique(),
  displayName: text('display_name').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  clientId: text('client_id'),
  clientSecretEnc: text('client_secret_enc'),
  issuer: text('issuer'),
  scopes: text('scopes'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .default(sql`(unixepoch())`)
    .notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .default(sql`(unixepoch())`)
    .notNull(),
  updatedBy: text('updated_by'),
})

/** 运行时元信息：auth 配置版本、seed 标记等 */
export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value'),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .default(sql`(unixepoch())`)
    .notNull(),
})
