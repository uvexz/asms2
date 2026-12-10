import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { client, insertFixture, setupTestDb } from '../setup/db'

import {
  getDefaultLevelId,
  getLevelsCache,
  listUpgradePaths,
  resolveUserCapabilities,
} from '#/server/levels'

beforeAll(setupTestDb)
beforeEach(async () => {
  // 迁移会写入 'default' 默认等级；每个用例前清掉自定义等级，并强制刷缓存
  await client.execute("DELETE FROM user_level WHERE id <> 'default'")
  await client.execute(
    "UPDATE user_level SET permanent_mailbox_limit = 5, temp_create_per_hour = 20, daily_send_limit = 5, allow_attachments = 1, permanent_domain_ids_json = NULL, temp_domain_ids_json = NULL, is_default = 1, sort_order = 0 WHERE id = 'default'",
  )
  await getLevelsCache(true)
})

async function makeLevel(
  id: string,
  patch: Record<string, string | number> = {},
): Promise<void> {
  await insertFixture('user_level', { id, name: `等级-${id}`, ...patch })
}

describe('等级能力解析', () => {
  it('无个人覆盖、无等级时回落默认等级', async () => {
    const caps = await resolveUserCapabilities({})
    expect(caps.level?.id).toBe('default')
    expect(caps.permanentMailboxLimit).toBe(5)
    expect(caps.tempCreatePerHour).toBe(20)
    expect(caps.dailySendLimit).toBe(5)
    expect(caps.allowAttachments).toBe(true)
    expect(caps.permanentDomainIds).toBeNull()
    expect(caps.tempDomainIds).toBeNull()
  })

  it('分配自定义等级时取其能力值', async () => {
    await makeLevel('vip', {
      permanent_mailbox_limit: 50,
      temp_create_per_hour: 100,
      daily_send_limit: 200,
      allow_attachments: 0,
    })
    await getLevelsCache(true)
    const caps = await resolveUserCapabilities({ levelId: 'vip' })
    expect(caps.level?.id).toBe('vip')
    expect(caps.permanentMailboxLimit).toBe(50)
    expect(caps.tempCreatePerHour).toBe(100)
    expect(caps.dailySendLimit).toBe(200)
    expect(caps.allowAttachments).toBe(false)
  })

  it('个人覆盖值优先于等级', async () => {
    await makeLevel('vip', {
      permanent_mailbox_limit: 50,
      daily_send_limit: 200,
    })
    await getLevelsCache(true)
    const caps = await resolveUserCapabilities({
      levelId: 'vip',
      mailboxLimit: 7,
      sendLimit: 9,
    })
    expect(caps.permanentMailboxLimit).toBe(7)
    expect(caps.dailySendLimit).toBe(9)
    // 临时每小时无个人覆盖，取等级值（该等级未设则用列默认 20）
    expect(caps.tempCreatePerHour).toBe(20)
  })

  it('等级不存在时回落到默认等级', async () => {
    const caps = await resolveUserCapabilities({ levelId: 'ghost' })
    expect(caps.level?.id).toBe('default')
    expect(caps.permanentMailboxLimit).toBe(5)
  })

  it('域名白名单：具体 id 解析为数组，空数组视为不限制', async () => {
    await makeLevel('scoped', {
      permanent_domain_ids_json: JSON.stringify(['d_test', 'd_other']),
      temp_domain_ids_json: JSON.stringify([]),
    })
    await getLevelsCache(true)
    const caps = await resolveUserCapabilities({ levelId: 'scoped' })
    expect(caps.permanentDomainIds).toEqual(['d_test', 'd_other'])
    expect(caps.tempDomainIds).toBeNull()
  })

  it('默认等级 id 可用于注册注入', async () => {
    expect(await getDefaultLevelId()).toBe('default')
  })

  it('升级路径返回排序更高的等级', async () => {
    await makeLevel('vip', { sort_order: 10, upgrade_hint: '联系管理员' })
    await getLevelsCache(true)
    const paths = await listUpgradePaths('default')
    expect(paths.map((item) => item.id)).toContain('vip')
    expect(paths.find((item) => item.id === 'vip')?.upgradeHint).toBe(
      '联系管理员',
    )
  })
})
