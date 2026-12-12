/**
 * 邮件可见性与归属的回归测试。
 *
 * 覆盖两条红线：
 *   - 可见性口径统一：侧栏看不到的邮箱（软删 / 未保留且已过期的别名邮箱），
 *     它的邮件同样不能被列出、读取、标记已读、移动或在会话里读到；
 *   - 越权：任何查询都必须带 userId，别人的邮件一律 404。
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  TEST_DOMAIN,
  TEST_PROVIDER,
  TEST_USER,
  client,
  insertFixture,
  setupTestDb,
  truncate,
} from '../setup/db'

import { removeMailbox } from '#/server/mail/mailbox'

import {
  getMessage,
  listMessages,
  listThread,
  markRead,
  updateMessage,
} from '#/server/mail/message'

const OTHER_USER = 'u_other'
const BASE = 1_700_000_000

beforeAll(async () => {
  await setupTestDb()
  await insertFixture('user', {
    id: OTHER_USER,
    email: 'other@example.com',
    name: 'other',
  })
})

beforeEach(() => truncate('message', 'message_fts', 'mailbox'))

async function addMailbox(
  id: string,
  opts: {
    kind?: 'permanent' | 'temp'
    status?: string
    expiresAt?: number | null
    retainedAt?: number | null
    userId?: string
  } = {},
) {
  await client.execute({
    sql: `INSERT OR IGNORE INTO mailbox
          (id, user_id, domain_id, local_part, address, kind, status, expires_at, retained_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      id,
      opts.userId ?? TEST_USER,
      TEST_DOMAIN,
      id,
      `${id}@t.local`,
      opts.kind ?? 'permanent',
      opts.status ?? 'active',
      opts.expiresAt ?? null,
      opts.retainedAt ?? null,
    ],
  })
}

async function addMessage(
  id: string,
  mailboxId: string,
  opts: { thread?: string | null; userId?: string } = {},
) {
  await client.execute({
    sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id,
          provider_message_id, thread_key, from_address, to_json, subject, is_read, received_at)
          VALUES (?, ?, ?, 'inbound', 'inbox', ?, ?, ?, 'a@example.com', '[]', 's', 0, ?)`,
    args: [
      id,
      opts.userId ?? TEST_USER,
      mailboxId,
      TEST_PROVIDER,
      id,
      opts.thread ?? null,
      BASE,
    ],
  })
}

/** 该邮箱下的邮件对当前用户是否「完全可见」 */
async function probe(messageId: string) {
  const listed = (
    await listMessages(TEST_USER, { folder: 'inbox' })
  ).items.some((item) => item.id === messageId)
  let readable = true
  await getMessage(TEST_USER, messageId).catch(() => {
    readable = false
  })
  let markable = true
  await markRead(TEST_USER, messageId, true).catch(() => {
    markable = false
  })
  let updatable = true
  await updateMessage(TEST_USER, messageId, { isStarred: true }).catch(() => {
    updatable = false
  })
  return { listed, readable, markable, updatable }
}

describe('可见性口径', () => {
  it('正常邮箱的邮件全可见', async () => {
    await addMailbox('mb_ok')
    await addMessage('m1', 'mb_ok')
    expect(await probe('m1')).toEqual({
      listed: true,
      readable: true,
      markable: true,
      updatable: true,
    })
  })

  it('软删邮箱的邮件全隐藏', async () => {
    await addMailbox('mb_del', { status: 'deleted' })
    await addMessage('m1', 'mb_del')
    expect(await probe('m1')).toEqual({
      listed: false,
      readable: false,
      markable: false,
      updatable: false,
    })
  })

  it('未保留且已过期的别名邮箱：列表、详情与写操作一起隐藏', async () => {
    await addMailbox('mb_exp', {
      kind: 'temp',
      expiresAt: BASE - 3600,
      retainedAt: null,
    })
    await addMessage('m1', 'mb_exp')
    expect(await probe('m1')).toEqual({
      listed: false,
      readable: false,
      markable: false,
      updatable: false,
    })
  })

  it('未保留但未过期的别名邮箱仍可见', async () => {
    const future = Math.floor(Date.now() / 1000) + 3600
    await addMailbox('mb_live', {
      kind: 'temp',
      expiresAt: future,
      retainedAt: null,
    })
    await addMessage('m1', 'mb_live')
    expect(await probe('m1')).toEqual({
      listed: true,
      readable: true,
      markable: true,
      updatable: true,
    })
  })

  it('已保留的别名邮箱（retainedAt 有值）永久可见', async () => {
    await addMailbox('mb_kept', {
      kind: 'temp',
      expiresAt: null,
      retainedAt: BASE,
    })
    await addMessage('m1', 'mb_kept')
    expect(await probe('m1')).toEqual({
      listed: true,
      readable: true,
      markable: true,
      updatable: true,
    })
  })

  it('会话里的邮件同样受可见性约束', async () => {
    await addMailbox('mb_ok')
    await addMailbox('mb_exp', {
      kind: 'temp',
      expiresAt: BASE - 3600,
      retainedAt: null,
    })
    await addMessage('m1', 'mb_ok', { thread: '<t1>' })
    await addMessage('m2', 'mb_exp', { thread: '<t1>' })

    const thread = await listThread(TEST_USER, 'm1')
    expect(thread.items.map((item) => item.id)).toEqual(['m1'])

    const list = await listMessages(TEST_USER, { folder: 'inbox' })
    expect(list.items[0].threadCount).toBe(1)
  })

  it('会话入口本身也拒绝不可见邮件', async () => {
    await addMailbox('mb_del', { status: 'deleted' })
    await addMessage('m1', 'mb_del', { thread: '<t1>' })
    expect((await listThread(TEST_USER, 'm1')).items).toEqual([])
  })
})

describe('越权', () => {
  it('别人的邮件：列表、详情、写操作一律不可见', async () => {
    await addMailbox('mb_other', { userId: OTHER_USER })
    await addMessage('m1', 'mb_other', { userId: OTHER_USER })

    expect(
      (await listMessages(TEST_USER, { folder: 'inbox' })).items,
    ).toHaveLength(0)
    await expect(getMessage(TEST_USER, 'm1')).rejects.toThrow()
    await expect(markRead(TEST_USER, 'm1', true)).rejects.toThrow()
    await expect(
      updateMessage(TEST_USER, 'm1', { isStarred: true }),
    ).rejects.toThrow()
  })

  it('邮件属于自己但邮箱属于别人：仍然不可见', async () => {
    await addMailbox('mb_other', { userId: OTHER_USER })
    // 故意制造「message.user_id 是自己、mailbox.user_id 是别人」的不一致数据
    await addMessage('m1', 'mb_other', { userId: TEST_USER })

    expect(
      (await listMessages(TEST_USER, { folder: 'inbox' })).items,
    ).toHaveLength(0)
    await expect(getMessage(TEST_USER, 'm1')).rejects.toThrow()
  })
})

describe('Reply-To', () => {
  it('详情解析原始 Reply-To 头，坏数据不阻塞读取', async () => {
    await addMailbox('mb_reply')
    await addMessage('m1', 'mb_reply')
    await client.execute({
      sql: 'UPDATE message SET reply_to_json = ? WHERE id = ?',
      args: [
        JSON.stringify(['Support <support@example.com>', 'not-an-email']),
        'm1',
      ],
    })

    const detail = await getMessage(TEST_USER, 'm1')
    expect(detail.replyTo).toEqual(['support@example.com'])
  })
})

describe('停用邮箱', () => {
  it('空列表不报 403，且用户可自行删除', async () => {
    await addMailbox('mb_disabled', { status: 'disabled' })
    const empty = await listMessages(TEST_USER, {
      folder: 'inbox',
      mailboxId: 'mb_disabled',
    })
    expect(empty.items).toEqual([])

    await addMessage('m1', 'mb_disabled')
    const list = await listMessages(TEST_USER, {
      folder: 'inbox',
      mailboxId: 'mb_disabled',
    })
    expect(list.items).toHaveLength(1)

    await removeMailbox(TEST_USER, 'mb_disabled')
    const row = (
      await client.execute(
        "SELECT status FROM mailbox WHERE id = 'mb_disabled'",
      )
    ).rows[0]
    expect(row.status).toBe('deleted')
  })
})
