import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { TEST_USER, client, insertFixture, setupTestDb } from '../setup/db'

import {
  applyLevelChange,
  describeAutoUpgrade,
  redeemUpgradeCode,
  runAutoUpgradeSweep,
} from '#/server/level-upgrade'
import { getLevelsCache } from '#/server/levels-cache'
import { resolveUserCapabilitiesById } from '#/server/levels'

const USER_B = 'u_auto_b'
const DAY = 86_400

beforeAll(async () => {
  await setupTestDb()
  await insertFixture('user', {
    id: USER_B,
    email: 'b@example.com',
    name: 'b',
  })
})

beforeEach(async () => {
  await client.execute('DELETE FROM level_upgrade_redemption')
  await client.execute('DELETE FROM level_upgrade_code')
  await client.execute('DELETE FROM audit_log')
  await client.execute('DELETE FROM rate_limit')
  // 先解除引用再删等级，否则撞外键（auto_upgrade_level_id 的外键是 NO ACTION）
  await client.execute(
    'UPDATE user SET level_id = NULL, level_since = NULL, mailbox_limit = NULL, send_limit = NULL',
  )
  await client.execute(
    'UPDATE user_level SET auto_upgrade_level_id = NULL, auto_upgrade_after_days = NULL',
  )
  await client.execute("DELETE FROM user_level WHERE id <> 'default'")
  await client.execute(
    "UPDATE user_level SET permanent_mailbox_limit = 5, temp_create_per_hour = 20, daily_send_limit = 5, allow_attachments = 1, permanent_domain_ids_json = NULL, temp_domain_ids_json = NULL, is_default = 1, sort_order = 0, auto_upgrade_level_id = NULL, auto_upgrade_after_days = NULL WHERE id = 'default'",
  )
  await getLevelsCache(true)
})

async function makeLevel(id: string, sortOrder: number): Promise<void> {
  await insertFixture('user_level', {
    id,
    name: `等级-${id}`,
    sort_order: sortOrder,
  })
  await getLevelsCache(true)
}

/** 给默认等级挂上自动升级规则 */
async function setDefaultRule(
  targetId: string | null,
  days: number | null,
): Promise<void> {
  await client.execute({
    sql: "UPDATE user_level SET auto_upgrade_level_id = ?, auto_upgrade_after_days = ? WHERE id = 'default'",
    args: [targetId, days],
  })
  await getLevelsCache(true)
}

async function setUserLevel(
  userId: string,
  levelId: string | null,
  sinceDaysAgo: number | null,
): Promise<void> {
  const since =
    sinceDaysAgo === null
      ? null
      : Math.floor(Date.now() / 1000) - sinceDaysAgo * DAY
  await client.execute({
    sql: 'UPDATE user SET level_id = ?, level_since = ? WHERE id = ?',
    args: [levelId, since, userId],
  })
}

async function makeCode(
  code: string,
  patch: Record<string, string | number> = {},
): Promise<void> {
  await insertFixture('level_upgrade_code', {
    id: `code_${code}`,
    code,
    level_id: 'vip',
    ...patch,
  })
}

describe('自动升级', () => {
  it('未配置规则时不升级', async () => {
    await makeLevel('vip', 10)
    await setUserLevel(TEST_USER, 'default', 365)
    const caps = await resolveUserCapabilitiesById(TEST_USER)
    expect(caps.level?.id).toBe('default')
  })

  it('到期后能力解析兜底升级并重置计时', async () => {
    await makeLevel('vip', 10)
    await setDefaultRule('vip', 7)
    await setUserLevel(TEST_USER, 'default', 8)

    const caps = await resolveUserCapabilitiesById(TEST_USER)
    expect(caps.level?.id).toBe('vip')

    const row = (
      await client.execute({
        sql: 'SELECT level_id, level_since FROM user WHERE id = ?',
        args: [TEST_USER],
      })
    ).rows[0]
    expect(String(row.level_id)).toBe('vip')
    // 升级后计时起点重置为当前时刻，不会立刻再次满足任何规则
    expect(Number(row.level_since)).toBeGreaterThan(
      Math.floor(Date.now() / 1000) - 60,
    )
  })

  it('未到期不升级', async () => {
    await makeLevel('vip', 10)
    await setDefaultRule('vip', 7)
    await setUserLevel(TEST_USER, 'default', 1)

    const caps = await resolveUserCapabilitiesById(TEST_USER)
    expect(caps.level?.id).toBe('default')
  })

  it('目标等级排序不高于当前等级时不升级（防循环）', async () => {
    await makeLevel('low', -5)
    await setDefaultRule('low', 1)
    await setUserLevel(TEST_USER, 'default', 30)

    const caps = await resolveUserCapabilitiesById(TEST_USER)
    expect(caps.level?.id).toBe('default')
  })

  it('sweep 批量升级：显式挂在该等级与跟随默认等级的用户都算', async () => {
    await makeLevel('vip', 10)
    await setDefaultRule('vip', 7)
    await setUserLevel(TEST_USER, 'default', 30)
    // level_id 为空表示跟随默认等级，同样按默认等级的规则计时
    await setUserLevel(USER_B, null, 30)

    const upgraded = await runAutoUpgradeSweep(await getLevelsCache(true))
    expect(upgraded).toBe(2)

    const rows = (
      await client.execute('SELECT id, level_id FROM user ORDER BY id')
    ).rows.map((row) => [String(row.id), String(row.level_id)])
    expect(rows).toEqual([
      [USER_B, 'vip'],
      [TEST_USER, 'vip'],
    ])
  })

  it('sweep 不触碰未到期的用户', async () => {
    await makeLevel('vip', 10)
    await setDefaultRule('vip', 7)
    await setUserLevel(TEST_USER, 'default', 30)
    await setUserLevel(USER_B, 'default', 1)

    expect(await runAutoUpgradeSweep(await getLevelsCache(true))).toBe(1)
  })

  it('条件改级：期望等级不匹配时失败', async () => {
    await makeLevel('vip', 10)
    await setUserLevel(TEST_USER, 'default', 30)

    expect(
      await applyLevelChange({
        userId: TEST_USER,
        expectedLevelId: 'default',
        toLevelId: 'vip',
      }),
    ).toBe(true)
    // 第二次用同一个期望值必须失败，避免覆盖别人刚做的改级
    expect(
      await applyLevelChange({
        userId: TEST_USER,
        expectedLevelId: 'default',
        toLevelId: 'vip',
      }),
    ).toBe(false)
  })

  it('展示口径：返回目标与到期时刻', async () => {
    await makeLevel('vip', 10)
    await setDefaultRule('vip', 7)
    await setUserLevel(TEST_USER, 'default', 2)

    const row = {
      levelId: 'default',
      levelSince: new Date(Date.now() - 2 * DAY * 1000),
      createdAt: new Date(Date.now() - 10 * DAY * 1000),
    }
    const plan = describeAutoUpgrade(await getLevelsCache(true), row)
    expect(plan?.targetId).toBe('vip')
    expect(plan?.at).toBe(row.levelSince.getTime() + 7 * DAY * 1000)
  })
})

describe('升级码兑换', () => {
  it('兑换成功后升级、计数 +1、留下兑换记录', async () => {
    await makeLevel('vip', 10)
    await makeCode('TESTCODE00000001')
    await setUserLevel(TEST_USER, 'default', 3)

    const result = await redeemUpgradeCode({
      userId: TEST_USER,
      code: 'test-code 0000 0001'.replace(/[\s-]/g, '').toLowerCase(),
      cache: await getLevelsCache(true),
    })
    expect(result.levelId).toBe('vip')

    const user = (
      await client.execute({
        sql: 'SELECT level_id FROM user WHERE id = ?',
        args: [TEST_USER],
      })
    ).rows[0]
    expect(String(user.level_id)).toBe('vip')

    const code = (
      await client.execute(
        "SELECT used_count FROM level_upgrade_code WHERE code = 'TESTCODE00000001'",
      )
    ).rows[0]
    expect(Number(code.used_count)).toBe(1)

    const redemptions = (
      await client.execute('SELECT count(*) AS c FROM level_upgrade_redemption')
    ).rows[0]
    expect(Number(redemptions.c)).toBe(1)
  })

  it('同一用户同一码只能兑换一次', async () => {
    await makeLevel('vip', 10)
    await makeCode('TESTCODE00000002')
    await setUserLevel(TEST_USER, 'default', 3)

    const cache = await getLevelsCache(true)
    await redeemUpgradeCode({
      userId: TEST_USER,
      code: 'TESTCODE00000002',
      cache,
    })
    // 兑换后用户已在 vip，先降回默认等级再验证「每人一次」这条独立约束
    await setUserLevel(TEST_USER, 'default', 3)
    await expect(
      redeemUpgradeCode({
        userId: TEST_USER,
        code: 'TESTCODE00000002',
        cache,
      }),
    ).rejects.toMatchObject({ code: 'conflict' })
  })

  it('次数用尽后不可兑换', async () => {
    await makeLevel('vip', 10)
    await makeCode('TESTCODE00000003', { max_uses: 1 })
    await setUserLevel(TEST_USER, 'default', 3)
    await setUserLevel(USER_B, 'default', 3)

    const cache = await getLevelsCache(true)
    await redeemUpgradeCode({
      userId: TEST_USER,
      code: 'TESTCODE00000003',
      cache,
    })
    await expect(
      redeemUpgradeCode({
        userId: USER_B,
        code: 'TESTCODE00000003',
        cache,
      }),
    ).rejects.toMatchObject({ code: 'conflict' })

    // 抢不到名额的一方不能留下兑换记录
    const redemptions = (
      await client.execute('SELECT count(*) AS c FROM level_upgrade_redemption')
    ).rows[0]
    expect(Number(redemptions.c)).toBe(1)
  })

  it('未生效 / 已过期 / 已停用的码都不可兑换', async () => {
    await makeLevel('vip', 10)
    const nowSec = Math.floor(Date.now() / 1000)
    await makeCode('FUTURE0000000001', { starts_at: nowSec + 3600 })
    await makeCode('EXPIRED000000001', { ends_at: nowSec - 3600 })
    await makeCode('DISABLED00000001', { enabled: 0 })
    await setUserLevel(TEST_USER, 'default', 3)
    const cache = await getLevelsCache(true)

    for (const code of [
      'FUTURE0000000001',
      'EXPIRED000000001',
      'DISABLED00000001',
    ]) {
      await expect(
        redeemUpgradeCode({ userId: TEST_USER, code, cache }),
      ).rejects.toMatchObject({ code: 'conflict' })
    }
  })

  it('目标等级不高于当前等级时拒绝兑换', async () => {
    await makeLevel('vip', 10)
    await makeCode('TESTCODE00000004')
    await setUserLevel(TEST_USER, 'vip', 3)

    await expect(
      redeemUpgradeCode({
        userId: TEST_USER,
        code: 'TESTCODE00000004',
        cache: await getLevelsCache(true),
      }),
    ).rejects.toMatchObject({ code: 'conflict' })
  })

  it('不存在的码返回 404', async () => {
    await makeLevel('vip', 10)
    await setUserLevel(TEST_USER, 'default', 3)
    await expect(
      redeemUpgradeCode({
        userId: TEST_USER,
        code: 'NOSUCHCODE000001',
        cache: await getLevelsCache(true),
      }),
    ).rejects.toMatchObject({ code: 'not_found', status: 404 })
  })

  it('连续尝试超过限流阈值后被拒', async () => {
    await makeLevel('vip', 10)
    await setUserLevel(TEST_USER, 'default', 3)
    const cache = await getLevelsCache(true)

    for (let i = 0; i < 10; i += 1) {
      await expect(
        redeemUpgradeCode({
          userId: TEST_USER,
          code: `GUESS000000${i}`,
          cache,
        }),
      ).rejects.toMatchObject({ code: 'not_found' })
    }
    await expect(
      redeemUpgradeCode({ userId: TEST_USER, code: 'GUESS0000010', cache }),
    ).rejects.toMatchObject({ code: 'rate_limited', status: 429 })
  })
})
