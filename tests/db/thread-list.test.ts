import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  TEST_DOMAIN,
  TEST_PROVIDER,
  TEST_USER,
  client,
  setupTestDb,
  truncate,
} from '../setup/db'

import { listMessages, listThread } from '#/server/mail/message'

const MAILBOX = 'mb_thread'

beforeAll(async () => {
  await setupTestDb()
  await client.execute({
    sql: `INSERT OR IGNORE INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
          VALUES (?, ?, ?, 'thread', 'thread@t.local', 'permanent', 'active')`,
    args: [MAILBOX, TEST_USER, TEST_DOMAIN],
  })
})

beforeEach(() => truncate('message', 'message_fts'))

async function add(
  id: string,
  opts: {
    thread?: string | null
    at: number
    folder?: string
    read?: boolean
    starred?: boolean
    subject?: string
  },
) {
  await client.execute({
    sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id,
          provider_message_id, thread_key, from_address, to_json, subject, is_read, is_starred, received_at)
          VALUES (?, ?, ?, 'inbound', ?, ?, ?, ?, 'a@example.com', '[]', ?, ?, ?, ?)`,
    args: [
      id,
      TEST_USER,
      MAILBOX,
      opts.folder ?? 'inbox',
      TEST_PROVIDER,
      id,
      opts.thread ?? null,
      opts.subject ?? 's',
      opts.read === false ? 0 : 1,
      opts.starred ? 1 : 0,
      opts.at,
    ],
  })
}

const BASE = 1_700_000_000

describe('按会话分页', () => {
  it('35 个会话：首页 30 + 游标，第二页 5', async () => {
    for (let i = 0; i < 35; i++) {
      // 每个会话两封，确保按会话而非按邮件计数
      await add(`a${i}`, { thread: `<t${i}>`, at: BASE + i * 10 })
      await add(`b${i}`, { thread: `<t${i}>`, at: BASE + i * 10 + 1 })
    }
    const first = await listMessages(TEST_USER, { folder: 'inbox' })
    expect(first.items).toHaveLength(30)
    expect(first.nextCursor).not.toBeNull()
    expect(first.items[0].id).toBe('b34')
    const second = await listMessages(TEST_USER, {
      folder: 'inbox',
      cursor: first.nextCursor!,
    })
    expect(second.items).toHaveLength(5)
    expect(second.nextCursor).toBeNull()
    const all = [...first.items, ...second.items].map((i) => i.threadKey)
    expect(new Set(all).size).toBe(35)
  })

  it('3 封会话只出现一次，代表最新一封，回收站不计数', async () => {
    await add('x1', { thread: '<x>', at: BASE + 1 })
    await add('x2', { thread: '<x>', at: BASE + 3 })
    await add('x3', { thread: '<x>', at: BASE + 2 })
    await add('x4', { thread: '<x>', at: BASE + 9, folder: 'trash' })
    await add('solo', { at: BASE + 5 })
    // 另一个只有 1 封的独立会话：会话数必须各算各的，不能都等于账号里的邮件总数
    await add('y1', { thread: '<y>', at: BASE + 6 })
    const { items } = await listMessages(TEST_USER, { folder: 'inbox' })
    expect(items.map((i) => i.id)).toEqual(['y1', 'solo', 'x2'])
    expect(items.map((i) => i.threadCount)).toEqual([1, 1, 3])
  })

  it('会话内任一未读 -> threadUnread', async () => {
    await add('u1', { thread: '<u>', at: BASE + 1, read: false })
    await add('u2', { thread: '<u>', at: BASE + 2 })
    await add('r1', { thread: '<r>', at: BASE + 3 })
    const { items } = await listMessages(TEST_USER, { folder: 'inbox' })
    const byId = Object.fromEntries(items.map((i) => [i.id, i]))
    expect(byId.u2.isRead).toBe(true)
    expect(byId.u2.threadUnread).toBe(true)
    expect(byId.r1.threadUnread).toBe(false)
  })

  it('搜索仍可用，代表为最新匹配邮件', async () => {
    await add('s1', { thread: '<s>', at: BASE + 1, subject: '发票已开具' })
    await add('s2', { thread: '<s>', at: BASE + 2, subject: '回复' })
    await add('o1', { at: BASE + 3, subject: '周报' })
    const { items } = await listMessages(TEST_USER, {
      folder: 'inbox',
      q: '发票',
    })
    expect(items.map((i) => i.id)).toEqual(['s1'])
    expect(items[0].threadCount).toBe(2)
  })

  it('长会话返回最近 50 封与总数', async () => {
    for (let i = 0; i < 55; i++) {
      await add(`t${i}`, { thread: '<long>', at: BASE + i })
    }
    const thread = await listThread(TEST_USER, 't54')
    expect(thread.total).toBe(55)
    expect(thread.items).toHaveLength(50)
    expect(thread.items[0].id).toBe('t5')
    expect(thread.items.at(-1)?.id).toBe('t54')
  })
})

describe('星标 / 未读视图', () => {
  it('星标视图跨文件夹，排除回收站', async () => {
    await add('s1', { at: BASE + 1, starred: true })
    await add('s2', { at: BASE + 2, starred: true, folder: 'archive' })
    await add('s3', { at: BASE + 3, starred: true, folder: 'trash' })
    await add('s4', { at: BASE + 4 })
    const { items } = await listMessages(TEST_USER, { folder: 'starred' })
    expect(items.map((item) => item.id)).toEqual(['s2', 's1'])
  })

  it('未读视图只返回未读且排除回收站', async () => {
    await add('u1', { at: BASE + 1, read: false })
    await add('u2', { at: BASE + 2, read: true })
    await add('u3', { at: BASE + 3, read: false, folder: 'trash' })
    const { items } = await listMessages(TEST_USER, { folder: 'unread' })
    expect(items.map((item) => item.id)).toEqual(['u1'])
  })
})
