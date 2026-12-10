import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { TEST_USER, client, insertFixture, setupTestDb } from '../setup/db'

import {
  bumpLevelsVersion,
  getDefaultLevelId,
  getLevelsCache,
  listUpgradePaths,
  parseDomainWhitelist,
  resolveUserCapabilities,
  resolveUserCapabilitiesById,
} from '#/server/levels'

beforeAll(setupTestDb)
beforeEach(async () => {
  // 先解除用户对自定义等级的引用，否则删等级会撞外键约束
  await client.execute({
    sql: 'UPDATE user SET level_id = NULL, mailbox_limit = NULL, send_limit = NULL WHERE id = ?',
    args: [TEST_USER],
  })
  // 迁移会写入 'default' 默认等级；每个用例前清掉自定义等级，并强制刷缓存
  await client.execute("DELETE FROM user_level WHERE id <> 'default'")
  await client.execute(
    "UPDATE user_level SET permanent_mailbox_limit = 5, temp_create_per_hour = 20, daily_send_limit = 5, permanent_prefix_min = 3, temp_prefix_min = 8, prefix_max = 32, new_account_send_cooldown_hours = 24, allow_attachments = 1, permanent_domain_ids_json = NULL, temp_domain_ids_json = NULL, is_default = 1, sort_order = 0 WHERE id = 'default'",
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
    expect(caps.permanentPrefixMin).toBe(3)
    expect(caps.tempPrefixMin).toBe(8)
    expect(caps.prefixMax).toBe(32)
    expect(caps.newAccountSendCooldownHours).toBe(24)
    expect(caps.allowAttachments).toBe(true)
    expect(caps.permanentDomainIds).toBeNull()
    expect(caps.tempDomainIds).toBeNull()
  })

  it('分配自定义等级时取其能力值', async () => {
    await makeLevel('vip', {
      permanent_mailbox_limit: 50,
      temp_create_per_hour: 100,
      daily_send_limit: 200,
      permanent_prefix_min: 6,
      temp_prefix_min: 12,
      prefix_max: 24,
      new_account_send_cooldown_hours: 0,
      allow_attachments: 0,
    })
    await getLevelsCache(true)
    const caps = await resolveUserCapabilities({ levelId: 'vip' })
    expect(caps.level?.id).toBe('vip')
    expect(caps.permanentMailboxLimit).toBe(50)
    expect(caps.tempCreatePerHour).toBe(100)
    expect(caps.dailySendLimit).toBe(200)
    expect(caps.permanentPrefixMin).toBe(6)
    expect(caps.tempPrefixMin).toBe(12)
    expect(caps.prefixMax).toBe(24)
    expect(caps.newAccountSendCooldownHours).toBe(0)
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

  it('配额、前缀最短长度与发信冷却不再读站点配置', async () => {
    await insertFixture('site_settings', { id: 'default' })
    await client.execute(
      "UPDATE site_settings SET permanent_prefix_min = 20, temp_prefix_min = 24, prefix_max = 12, new_account_send_cooldown_hours = 0, default_mailbox_limit = 99 WHERE id = 'default'",
    )
    const caps = await resolveUserCapabilities({})
    expect(caps.permanentMailboxLimit).toBe(5)
    expect(caps.permanentPrefixMin).toBe(3)
    expect(caps.tempPrefixMin).toBe(8)
    expect(caps.prefixMax).toBe(32)
    expect(caps.newAccountSendCooldownHours).toBe(24)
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
    await makeLevel('vip', {
      sort_order: 10,
      upgrade_hint: '联系管理员',
      temp_create_per_hour: 60,
    })
    await getLevelsCache(true)
    const paths = await listUpgradePaths(await resolveUserCapabilities({}))
    expect(paths.map((item) => item.id)).toContain('vip')
    const vip = paths.find((item) => item.id === 'vip')
    expect(vip?.upgradeHint).toBe('联系管理员')
    // 升级项要告诉用户升级后能得到什么：按当前生效能力算差值
    expect(vip?.benefits).toContain('临时邮箱 20 → 60 个/小时')
    expect(vip?.caveats).toEqual([])
  })

  it('升级路径合并个人覆盖值作基线，并标出降级项', async () => {
    await makeLevel('vip', {
      sort_order: 10,
      permanent_mailbox_limit: 50,
      daily_send_limit: 200,
      allow_attachments: 1,
      permanent_domain_ids_json: JSON.stringify(['d_only']),
    })
    await getLevelsCache(true)
    const caps = await resolveUserCapabilities({
      mailboxLimit: 80,
      sendLimit: 300,
    })
    const vip = (await listUpgradePaths(caps)).find((item) => item.id === 'vip')
    // 个人覆盖值高于目标等级时不能算作提升
    expect(vip?.benefits).not.toContain('长期邮箱 5 → 50 个')
    expect(vip?.caveats).toContain('长期邮箱 80 → 50 个')
    expect(vip?.caveats).toContain('每日发件 300 → 200 封/天')
    // 当前不限域名、目标限制白名单时属于限制
    expect(vip?.caveats).toContain('长期域名限制为 1 个')
    // 附件从「不支持」变「支持」算提升
    await client.execute(
      "UPDATE user_level SET allow_attachments = 0 WHERE id = 'default'",
    )
    await getLevelsCache(true)
    const restricted = await listUpgradePaths(await resolveUserCapabilities({}))
    expect(restricted.find((item) => item.id === 'vip')?.benefits).toContain(
      '新增附件接收',
    )
  })

  it('未分配等级时升级路径不含默认等级本身', async () => {
    await makeLevel('vip', { sort_order: 10 })
    await getLevelsCache(true)
    // 能力层已把空等级回落成默认等级，默认等级不是可升级项
    const paths = await listUpgradePaths(await resolveUserCapabilities({}))
    expect(paths.map((item) => item.id)).not.toContain('default')
    expect(paths.map((item) => item.id)).toContain('vip')
  })

  it('等级 id 失效时升级路径按默认等级计算', async () => {
    await makeLevel('vip', { sort_order: 10 })
    await getLevelsCache(true)
    const paths = await listUpgradePaths(
      await resolveUserCapabilities({ levelId: 'ghost' }),
    )
    expect(paths.map((item) => item.id)).not.toContain('default')
  })

  it('按 userId 解析时以数据库字段为准', async () => {
    await makeLevel('vip', { daily_send_limit: 200 })
    await client.execute({
      sql: 'UPDATE user SET level_id = ?, send_limit = NULL WHERE id = ?',
      args: ['vip', TEST_USER],
    })
    await getLevelsCache(true)
    const caps = await resolveUserCapabilitiesById(TEST_USER)
    expect(caps.level?.id).toBe('vip')
    expect(caps.dailySendLimit).toBe(200)
  })

  it('账号不存在时按 userId 解析抛 401', async () => {
    await expect(
      resolveUserCapabilitiesById('no_such_user'),
    ).rejects.toMatchObject({ code: 'unauthorized', status: 401 })
  })

  it('bump 版本后本实例缓存立即失效', async () => {
    await getLevelsCache(true)
    expect((await resolveUserCapabilities({})).dailySendLimit).toBe(5)

    await client.execute(
      "UPDATE user_level SET daily_send_limit = 99 WHERE id = 'default'",
    )
    await bumpLevelsVersion()
    // 不再需要等 10s TTL：本实例下一次解析即读到新值
    expect((await resolveUserCapabilities({})).dailySendLimit).toBe(99)
  })
})

describe('域名白名单解析', () => {
  it('null / 空串 / 空数组视为未配置', () => {
    expect(parseDomainWhitelist(null)).toEqual({ ok: true, ids: null })
    expect(parseDomainWhitelist('')).toEqual({ ok: true, ids: null })
    expect(parseDomainWhitelist('[]')).toEqual({ ok: true, ids: null })
  })

  it('合法数组去重并去空白', () => {
    expect(parseDomainWhitelist('["d_a"," d_b ","d_a"]')).toEqual({
      ok: true,
      ids: ['d_a', 'd_b'],
    })
  })

  it('非法 JSON / 非数组 / 含非字符串或空串元素判为损坏', () => {
    expect(parseDomainWhitelist('not-json')).toEqual({ ok: false })
    expect(parseDomainWhitelist('{"a":1}')).toEqual({ ok: false })
    expect(parseDomainWhitelist('["d_a",1]')).toEqual({ ok: false })
    expect(parseDomainWhitelist('["  "]')).toEqual({ ok: false })
  })

  it('白名单损坏时按空名单处理，不得放宽为不限制', async () => {
    await client.execute(
      "UPDATE user_level SET permanent_domain_ids_json = 'not-json', temp_domain_ids_json = '{\"a\":1}' WHERE id = 'default'",
    )
    await getLevelsCache(true)
    const caps = await resolveUserCapabilities({})
    expect(caps.permanentDomainIds).toEqual([])
    expect(caps.tempDomainIds).toEqual([])
  })
})
