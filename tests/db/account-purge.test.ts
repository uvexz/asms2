import { beforeAll, describe, expect, it } from 'vitest'

import { TEST_USER, client, insertFixture, setupTestDb } from '../setup/db'

const { purgeUserAccount } = await import('#/server/account/purge')

beforeAll(async () => {
  await setupTestDb()
})

describe('账号注销数据清理', () => {
  it('显式删除 spam_filter（含加密 API Key），不依赖外键级联', async () => {
    await insertFixture('spam_filter', {
      user_id: TEST_USER,
      enabled: 1,
      base_url: 'https://api.example.com/v1',
      api_key_enc: 'v1.invalid',
      model: 'demo',
    })

    await insertFixture('spam_decision', {
      id: 'sd_test',
      user_id: TEST_USER,
      from_address: 'promo@example.com',
      outcome: 'ham',
    })

    await purgeUserAccount(TEST_USER)

    const spam = await client.execute('SELECT COUNT(*) AS n FROM spam_filter')
    const decisions = await client.execute(
      'SELECT COUNT(*) AS n FROM spam_decision',
    )
    const users = await client.execute('SELECT COUNT(*) AS n FROM user')
    expect(Number(spam.rows[0]?.n)).toBe(0)
    expect(Number(decisions.rows[0]?.n)).toBe(0)
    expect(Number(users.rows[0]?.n)).toBe(0)
  })
})
