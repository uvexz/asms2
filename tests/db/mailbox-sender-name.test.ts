import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { TEST_DOMAIN, TEST_USER, client, setupTestDb } from '../setup/db'

const { updateMailboxSenderName } = await import('#/server/mail/mailbox')

beforeAll(async () => {
  await setupTestDb()
})

beforeEach(async () => {
  await client.execute('DELETE FROM mailbox')
})

async function insertMailbox(
  id: string,
  kind: 'permanent' | 'temp',
  displayName: string | null = null,
) {
  await client.execute({
    sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, display_name, kind, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
    args: [id, TEST_USER, TEST_DOMAIN, id, `${id}@t.local`, displayName, kind],
  })
}

describe('主邮箱发件名', () => {
  it('设置时去除首尾空白并返回更新后的邮箱视图', async () => {
    await insertMailbox('mb_perm', 'permanent')

    const view = await updateMailboxSenderName(
      TEST_USER,
      'mb_perm',
      '  Alice  ',
    )

    expect(view.displayName).toBe('Alice')
    const row = await client.execute({
      sql: 'SELECT display_name FROM mailbox WHERE id = ?',
      args: ['mb_perm'],
    })
    expect(row.rows[0]?.display_name).toBe('Alice')
  })

  it('传空值时清空发件名，发信回退到用户昵称', async () => {
    await insertMailbox('mb_perm', 'permanent', 'Alice')

    const view = await updateMailboxSenderName(TEST_USER, 'mb_perm', '   ')

    expect(view.displayName).toBeNull()
  })

  it('别名邮箱不允许配置发件名', async () => {
    await insertMailbox('mb_temp', 'temp')

    await expect(
      updateMailboxSenderName(TEST_USER, 'mb_temp', 'x'),
    ).rejects.toMatchObject({ code: 'validation_failed', status: 400 })
  })

  it('不能修改不属于自己的邮箱', async () => {
    await insertMailbox('mb_perm', 'permanent')

    await expect(
      updateMailboxSenderName('u_other', 'mb_perm', 'x'),
    ).rejects.toMatchObject({ code: 'not_found', status: 404 })
  })
})
