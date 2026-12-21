import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { TEST_USER, client, setupTestDb } from '../setup/db'

const { decideSpamForUser, listSpamDecisions, saveSpamFilter } =
  await import('#/server/mail/spam')

const MAIL = {
  from: 'promo@example.com',
  fromName: 'Promo',
  subject: '限时优惠',
  text: '点击链接领取奖品',
}

function stubModel(noul: number, model = 'jev-latest') {
  const fetchMock = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          model,
          answers: { spam: { type: 'noul', noul } },
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeAll(async () => {
  await setupTestDb()
})

beforeEach(async () => {
  await client.execute('DELETE FROM spam_decision')
  await client.execute('DELETE FROM spam_filter')
  await saveSpamFilter(TEST_USER, {
    enabled: true,
    baseUrl: 'https://api.typesafe.test/v1',
    model: 'jev-latest',
    action: 'spam',
    apiKey: 'sk-test-1234',
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('反垃圾决策模型处理记录', () => {
  it('模型判定为正常邮件时记录 ham', async () => {
    stubModel(0.12)

    const action = await decideSpamForUser(TEST_USER, MAIL)
    expect(action).toBeNull()

    const page = await listSpamDecisions(TEST_USER)
    expect(page.hasMore).toBe(false)
    expect(page.rows).toHaveLength(1)
    expect(page.rows[0]).toMatchObject({
      fromAddress: MAIL.from,
      subject: MAIL.subject,
      model: 'jev-latest',
      probability: 0.12,
      outcome: 'ham',
      error: null,
    })
  })

  it('命中垃圾邮件时按配置动作记录', async () => {
    await saveSpamFilter(TEST_USER, {
      enabled: true,
      baseUrl: 'https://api.typesafe.test/v1',
      model: 'jev-latest',
      action: 'trash',
      apiKey: 'sk-test-1234',
    })
    stubModel(0.93)

    const action = await decideSpamForUser(TEST_USER, MAIL)
    expect(action).toBe('trash')

    const page = await listSpamDecisions(TEST_USER)
    expect(page.rows).toHaveLength(1)
    expect(page.rows[0]).toMatchObject({
      probability: 0.93,
      outcome: 'trash',
      error: null,
    })
  })

  it('模型请求失败时记录 error 并仍然放行', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('upstream error', { status: 500 })),
    )

    const action = await decideSpamForUser(TEST_USER, MAIL)
    expect(action).toBeNull()

    const page = await listSpamDecisions(TEST_USER)
    expect(page.rows).toHaveLength(1)
    expect(page.rows[0]).toMatchObject({
      probability: null,
      outcome: 'error',
      error: '决策模型返回 500',
    })
  })

  it('按时间倒序分页且只返回当前用户的记录', async () => {
    await client.execute({
      sql: `INSERT INTO spam_decision
        (id, user_id, from_address, subject, model, probability, outcome, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        'sd_old',
        TEST_USER,
        'old@example.com',
        'old',
        'm',
        0.1,
        'ham',
        100,
      ],
    })
    await client.execute({
      sql: `INSERT INTO spam_decision
        (id, user_id, from_address, subject, model, probability, outcome, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        'sd_mid',
        TEST_USER,
        'mid@example.com',
        'mid',
        'm',
        0.2,
        'ham',
        200,
      ],
    })
    await client.execute({
      sql: `INSERT INTO spam_decision
        (id, user_id, from_address, subject, model, probability, outcome, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        'sd_new',
        TEST_USER,
        'new@example.com',
        'new',
        'm',
        0.9,
        'spam',
        300,
      ],
    })
    await client.execute({
      sql: `INSERT INTO spam_decision
        (id, user_id, from_address, subject, model, probability, outcome, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: ['sd_other', 'u_other', 'x@example.com', 'x', 'm', 0.5, 'ham', 400],
    })

    const first = await listSpamDecisions(TEST_USER, { limit: 2, offset: 0 })
    expect(first.hasMore).toBe(true)
    expect(first.rows.map((row) => row.id)).toEqual(['sd_new', 'sd_mid'])

    const second = await listSpamDecisions(TEST_USER, { limit: 2, offset: 2 })
    expect(second.hasMore).toBe(false)
    expect(second.rows.map((row) => row.id)).toEqual(['sd_old'])
  })
})
