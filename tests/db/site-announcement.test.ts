import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'

import { setupTestDb, db } from '../setup/db'

import { siteSettings } from '#/db/schema'
import { getPublicSiteConfig, getSiteSettings } from '#/server/settings'

beforeAll(setupTestDb)

afterEach(async () => {
  await db
    .update(siteSettings)
    .set({ announcementMarkdown: '' })
    .where(eq(siteSettings.id, 'default'))
  await getSiteSettings(true)
})

describe('全站公告配置', () => {
  it('迁移后默认公告为空，并随公开站点配置下发', async () => {
    const initial = await getSiteSettings(true)
    expect(initial.announcementMarkdown).toBe('')
    expect((await getPublicSiteConfig()).announcementMarkdown).toBe('')

    const markdown = '## 维护通知\n\n今晚 **23:00** 维护。'
    await db
      .update(siteSettings)
      .set({ announcementMarkdown: markdown })
      .where(eq(siteSettings.id, 'default'))
    await getSiteSettings(true)

    expect((await getSiteSettings()).announcementMarkdown).toBe(markdown)
    expect((await getPublicSiteConfig()).announcementMarkdown).toBe(markdown)
  })
})
