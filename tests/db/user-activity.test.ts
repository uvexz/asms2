import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  TEST_USER,
  client,
  insertFixture,
  setupTestDb,
  truncate,
} from '../setup/db'

const { recordUserActivity } = await import('#/server/activity')
const { purgeUserAccount } = await import('#/server/account/purge')

beforeAll(async () => {
  await setupTestDb()
})

beforeEach(async () => {
  await truncate('user_activity')
})

describe('user activity log', () => {
  it('写入动作、脱敏摘要与时间', async () => {
    await recordUserActivity(
      TEST_USER,
      'mail.send',
      { subject: 'hi', to: ['bob@example.com'] },
      { createdAt: new Date('2026-01-02T03:04:05Z') },
    )

    const rows = await client.execute(
      'SELECT user_id, action, detail_json, created_at FROM user_activity',
    )
    expect(rows.rows).toHaveLength(1)
    expect(rows.rows[0]?.user_id).toBe(TEST_USER)
    expect(rows.rows[0]?.action).toBe('mail.send')
    expect(JSON.parse(String(rows.rows[0]?.detail_json))).toEqual({
      subject: 'hi',
      to: ['bob@example.com'],
    })
    expect(Number(rows.rows[0]?.created_at)).toBe(
      Math.floor(new Date('2026-01-02T03:04:05Z').getTime() / 1000),
    )
  })

  it('账号注销时显式删除操作日志（不依赖级联）', async () => {
    const userId = 'u_activity_purge'
    await insertFixture('user', {
      id: userId,
      email: 'purge@example.com',
      name: 'purge',
    })
    await recordUserActivity(userId, 'auth.sign_in')

    await purgeUserAccount(userId)

    const activity = await client.execute({
      sql: 'SELECT count(*) AS count FROM user_activity WHERE user_id = ?',
      args: [userId],
    })
    expect(Number(activity.rows[0]?.count)).toBe(0)

    const users = await client.execute({
      sql: 'SELECT count(*) AS count FROM user WHERE id = ?',
      args: [userId],
    })
    expect(Number(users.rows[0]?.count)).toBe(0)
  })
})
