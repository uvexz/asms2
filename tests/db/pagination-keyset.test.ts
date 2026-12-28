import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  TEST_DOMAIN,
  TEST_USER,
  client,
  insertFixture,
  setupTestDb,
  truncate,
} from '../setup/db'

const { listSpamDecisions, saveSpamFilter } = await import('#/server/mail/spam')
const { listMailboxesPage } = await import('#/server/mail/mailbox')
const { listMessages } = await import('#/server/mail/message')

beforeAll(async () => {
  await setupTestDb()
  await saveSpamFilter(TEST_USER, {
    enabled: false,
    action: 'spam',
  })
})

beforeEach(async () => {
  await truncate('spam_decision', 'message', 'message_body')
  await client.execute('DELETE FROM mailbox')
})

describe('P2 keyset 与扁平查询', () => {
  it('listSpamDecisions cursor 在同毫秒记录上跨页不重不漏，非法游标 400', async () => {
    for (let i = 0; i < 5; i++) {
      await client.execute({
        sql: `INSERT INTO spam_decision (id, user_id, from_address, outcome, created_at)
              VALUES (?, ?, 's@example.com', 'ham', 1700000000)`,
        args: [`sd_${i}`, TEST_USER],
      })
    }

    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await listSpamDecisions(TEST_USER, {
        limit: 2,
        ...(cursor ? { cursor } : {}),
      })
      pages += 1
      for (const r of page.rows) seen.push(r.id)
      cursor = page.nextCursor ?? undefined
      if (!page.hasMore) {
        expect(cursor).toBeUndefined()
        break
      }
    } while (cursor && pages < 10)

    expect(pages).toBe(3)
    expect(seen).toHaveLength(5)
    expect(new Set(seen).size).toBe(5)

    // 旧 offset 路径仍可用（向后兼容）
    const offsetPage = await listSpamDecisions(TEST_USER, {
      limit: 2,
      offset: 2,
    })
    expect(offsetPage.rows).toHaveLength(2)
    expect(offsetPage.nextCursor).toBeTruthy()

    await expect(
      listSpamDecisions(TEST_USER, { cursor: 'bad-cursor' }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('listMailboxesPage keyset 同秒边界正确，扁平列表 SQL 无窗口函数', async () => {
    for (let i = 0; i < 4; i++) {
      await insertFixture('mailbox', {
        id: `kb_${i}`,
        user_id: TEST_USER,
        domain_id: TEST_DOMAIN,
        local_part: `kb${i}`,
        address: `kb${i}@t.local`,
        kind: 'agent',
        status: 'active',
        created_at: 1700000000,
      })
    }
    const p1 = await listMailboxesPage(TEST_USER, {
      kind: 'agent',
      limit: 3,
    })
    const p2 = await listMailboxesPage(TEST_USER, {
      kind: 'agent',
      limit: 3,
      cursor: p1.nextCursor!,
    })
    expect(p1.items).toHaveLength(3)
    expect(p2.items).toHaveLength(1)
    expect(p2.nextCursor).toBeNull()
    expect(new Set([...p1.items, ...p2.items].map((m) => m.id)).size).toBe(4)

    // 同 thread_key 两封邮件在 flat 下都返回，且游标翻页正常
    for (const [id, at] of [
      ['fm_1', 1700000001000],
      ['fm_2', 1700000002000],
      ['fm_3', 1700000003000],
    ] as const) {
      await client.execute({
        sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id, from_address, to_json, thread_key, received_at, created_at)
              VALUES (?, ?, 'kb_0', 'inbound', 'inbox', 'p', 'a@x.com', '[]', 'one_thread', ?, ?)`,
        args: [id, TEST_USER, at, at],
      })
    }
    const flatPage = await listMessages(TEST_USER, {
      mailboxId: 'kb_0',
      folder: 'inbox',
      view: 'flat',
      limit: 2,
    })
    expect(flatPage.items.map((m) => m.id)).toEqual(['fm_3', 'fm_2'])
    expect(flatPage.nextCursor).toBeTruthy()

    const rest = await listMessages(TEST_USER, {
      mailboxId: 'kb_0',
      folder: 'inbox',
      view: 'flat',
      limit: 2,
      cursor: flatPage.nextCursor!,
    })
    expect(rest.items.map((m) => m.id)).toEqual(['fm_1'])
  })
})
