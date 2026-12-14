import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { TEST_USER, client, setupTestDb } from '../setup/db'

const { saveSpamFilter } = await import('#/server/mail/spam')

beforeAll(async () => {
  await setupTestDb()
})

beforeEach(async () => {
  await client.execute('DELETE FROM spam_filter')
})

describe('反垃圾 Base URL 校验', () => {
  it('拒绝本机/内网地址', async () => {
    await expect(
      saveSpamFilter(TEST_USER, {
        enabled: false,
        baseUrl: 'https://127.0.0.1:8080/v1',
        model: 'demo',
        action: 'spam',
      }),
    ).rejects.toThrow(/本机|内网/)
  })

  it('修改 Base URL 必须重新填写 API Key', async () => {
    await saveSpamFilter(TEST_USER, {
      enabled: false,
      baseUrl: 'https://api.example.com/v1',
      model: 'demo',
      action: 'spam',
      apiKey: 'sk-test-1234',
    })
    await expect(
      saveSpamFilter(TEST_USER, {
        enabled: false,
        baseUrl: 'https://other.example.com/v1',
        model: 'demo',
        action: 'spam',
      }),
    ).rejects.toThrow(/重新填写 API Key/)
  })
})
