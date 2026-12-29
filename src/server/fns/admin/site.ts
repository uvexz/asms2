import { createServerFn } from '@tanstack/react-start'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db/client'
import { siteSettings } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { invalidatePublicLoginConfig } from '#/server/auth/public-providers'
import { attempt } from '#/server/errors'
import { bumpSiteSettingsVersion, getSiteSettings } from '#/server/settings'
import { isValidTimeZone } from '#/lib/timezone'
import { MAX_ANNOUNCEMENT_CHARS } from '#/lib/announcement'

import { audit } from './shared'

export const adminGetSettingsFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      await requireAdmin()
      return getSiteSettings(true)
    }),
)

const settingsPatchSchema = z.object({
  siteName: z.string().min(1).max(60).optional(),
  siteDescription: z.string().max(200).optional(),
  logoUrl: z.string().max(500).nullable().optional(),
  faviconUrl: z.string().max(500).nullable().optional(),
  siteUrl: z.string().max(200).nullable().optional(),
  contactEmail: z.string().max(200).nullable().optional(),
  icpRecord: z.string().max(200).nullable().optional(),
  footerText: z.string().max(200).nullable().optional(),
  announcementMarkdown: z.string().max(MAX_ANNOUNCEMENT_CHARS).optional(),
  registrationEnabled: z.boolean().optional(),
  captchaEnabled: z.boolean().optional(),
  // 配额、前缀最短长度、发件与附件权限统一由用户等级管理，不再接受站点侧写入。
  tempTtlMinutes: z.number().int().min(5).max(10080).optional(),
  tempGraceMinutes: z.number().int().min(0).max(10080).optional(),
  tempCooldownHours: z.number().int().min(0).max(720).optional(),
  permanentCooldownDays: z.number().int().min(0).max(365).optional(),
  allowTempSend: z.boolean().optional(),
  allowUserDomainChoice: z.boolean().optional(),
  trashRetentionDays: z.number().int().min(1).max(365).optional(),
  orphanRetentionDays: z.number().int().min(1).max(365).optional(),
  deletedMailboxRetentionDays: z.number().int().min(0).max(3650).optional(),
  // 非法时区会让 usageDateFor 抛 RangeError，进而打挂发件/配额/收件
  timezone: z
    .string()
    .max(60)
    .refine(
      (value) => isValidTimeZone(value),
      '时区不合法，请填写 IANA 时区（如 Asia/Shanghai）',
    )
    .optional(),
})

export const adminUpdateSettingsFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => settingsPatchSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      await db
        .update(siteSettings)
        .set({ ...data, updatedAt: new Date(), updatedBy: actor.id })
        .where(eq(siteSettings.id, 'default'))
      // bump 版本号让其他实例在下一个 TTL 窗口内重载；本实例由 force 立即重载
      await bumpSiteSettingsVersion()
      // 站点配置参与登录页展示（邮箱验证开关），同步失效公开登录配置缓存
      invalidatePublicLoginConfig()
      await audit(actor.id, 'site.update', 'site', 'default', data)
      return getSiteSettings(true)
    }),
  )
