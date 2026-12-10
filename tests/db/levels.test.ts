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

  it('未分配等级时升级路径不含默认等级本身', async () => {
    await makeLevel('vip', { sort_order: 10 })
    await getLevelsCache(true)
    // levelId 为空（跟随默认等级）时，默认等级不是可升级项
    const paths = await listUpgradePaths(null)
    expect(paths.map((item) => item.id)).not.toContain('default')
    expect(paths.map((item) => item.id)).toContain('vip')
  })

  it('等级 id 失效时升级路径按默认等级计算', async () => {
    await makeLevel('vip', { sort_order: 10 })
    await getLevelsCache(true)
    const paths = await listUpgradePaths('ghost')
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
