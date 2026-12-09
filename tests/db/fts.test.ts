import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  TEST_DOMAIN,
  TEST_USER,
  client,
  insertFixture,
  setupTestDb,
  truncate,
} from '../setup/db'

import { ftsInsert, ftsPhrase } from '#/server/mail/fts'
import { listMessages } from '#/server/mail/message'

const MAILBOX = 'mb_fts'

beforeAll(async () => {
  await setupTestDb()
  await insertFixture('user', {
    id: 'other_user',
    email: 'other@example.com',
    name: 'other',
  })
  await client.execute({
    sql: `INSERT OR IGNORE INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
          VALUES (?, ?, ?, 'fts', 'fts@t.local', 'permanent', 'active')`,
    args: [MAILBOX, TEST_USER, TEST_DOMAIN],
  })
})

beforeEach(() => truncate('message', 'message_fts'))

async function addMessage(
  id: string,
  userId: string,
  subject: string,
  text: string,
) {
  await client.execute({
    sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id,
          provider_message_id, from_address, to_json, subject, received_at)
          VALUES (?, ?, ?, 'inbound', 'inbox', 'p_test', ?, 'a@example.com', '[]', ?, unixepoch())`,
    args: [id, userId, MAILBOX, id, subject],
  })
  await ftsInsert({
    messageId: id,
    userId,
    subject,
    fromName: null,
    fromAddress: 'a@example.com',
    text,
  })
}

const search = (q: string) =>
  listMessages(TEST_USER, { folder: 'inbox', q }).then((r) =>
    r.items.map((i) => i.id),
  )

describe('全文检索', () => {
  it('命中正文中的中文子串', async () => {
    await addMessage('m1', TEST_USER, '登录提醒', '您的验证码是 123456')
    await addMessage('m2', TEST_USER, '周报', '本周进展顺利')
    expect(await search('验证码')).toEqual(['m1'])
  })

  it('2 字查询退回 LIKE，仍能搜主题', async () => {
    await addMessage('m3', TEST_USER, '发票已开具', '附件请查收')
    expect(await search('发票')).toEqual(['m3'])
  })

  it('不会搜到其他用户的邮件', async () => {
    await addMessage('m4', 'other_user', 'x', '机密验证码内容')
    expect(await search('验证码')).toEqual([])
  })

  it('MATCH 语法字符被当作字面量', async () => {
    expect(ftsPhrase('a"b OR c')).toBe('"a""b OR c"')
    await addMessage('m5', TEST_USER, 's', 'hello world')
    await expect(search('"OR* NEAR(')).resolves.toEqual([])
  })
})

describe('列表会话计数', () => {
  it('同会话邮件返回 threadKey 与 threadCount', async () => {
    for (const [id, folder] of [
      ['t1', 'inbox'],
      ['t2', 'inbox'],
      ['t3', 'trash'],
    ] as const) {
      await client.execute({
        sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id,
              provider_message_id, thread_key, from_address, to_json, subject, received_at)
              VALUES (?, ?, ?, 'inbound', ?, 'p_test', ?, '<root@x>', 'a@example.com', '[]', 's', unixepoch())`,
        args: [id, TEST_USER, MAILBOX, folder, id],
      })
    }
    const { items } = await listMessages(TEST_USER, { folder: 'inbox' })
    // 按会话分页：同会话只返回一行代表
    expect(items).toHaveLength(1)
    // 回收站里的不计入
    expect(items[0].threadKey).toBe('<root@x>')
    expect(items[0].threadCount).toBe(2)
  })
})
