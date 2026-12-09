import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * 附件对象存储（S3 兼容），单行：id 恒为 'default'。
 * enabled 且配置完整时才开放附件下载；Secret 用 secret-box 加密。
 */
export const storageConfig = sqliteTable('storage_config', {
  id: text('id').primaryKey().default('default'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  endpoint: text('endpoint'),
  region: text('region').notNull().default('auto'),
  bucket: text('bucket'),
  accessKeyId: text('access_key_id'),
  secretAccessKeyEnc: text('secret_access_key_enc'),
  secretAccessKeyLast4: text('secret_access_key_last4'),
  forcePathStyle: integer('force_path_style', { mode: 'boolean' })
    .notNull()
    .default(true),
  /** 对象键前缀，归一为以 / 结尾或空串 */
  keyPrefix: text('key_prefix').notNull().default('attachments/'),
  maxAttachmentBytes: integer('max_attachment_bytes')
    .notNull()
    .default(25 * 1024 * 1024),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .default(sql`(unixepoch())`)
    .notNull(),
  updatedBy: text('updated_by'),
})
