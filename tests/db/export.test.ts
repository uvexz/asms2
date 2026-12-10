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

const { buildEml, buildMbox } = await import('#/server/mail/export')

const MAILBOX = 'mb_export'
const OTHER_MAILBOX = 'mb_export_other'
const OTHER_USER = 'u_export_other'
const AT = 1_700_000_000

beforeAll(async () => {
  await setupTestDb()
  await insertFixture('user', {
    id: OTHER_USER,
    email: 'other-export@example.com',
    name: 'other',
  })
})

beforeEach(async () => {
  await truncate('attachment', 'message_body', 'message', 'mailbox')
})

async function addMailbox(id: string, userId = TEST_USER, address = id) {
  await client.execute({
    sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
          VALUES (?, ?, ?, ?, ?, 'permanent', 'active')`,
    args: [id, userId, TEST_DOMAIN, id, `${address}@t.local`],
  })
}

async function addMessage(
  id: string,
  mailboxId: string,
  options: {
    userId?: string
    subject?: string
    folder?: string
    to?: string[]
    cc?: string[]
    replyTo?: string[]
    html?: string
    text?: string
  } = {},
) {
  await client.execute({
    sql: `INSERT INTO message
          (id, user_id, mailbox_id, direction, folder, provider_config_id, provider_message_id,
           internet_message_id, from_name, from_address, to_json, cc_json, reply_to_json,
           subject, is_read, received_at)
          VALUES (?, ?, ?, 'inbound', ?, ?, ?, ?, 'Alice', 'alice@example.com', ?, ?, ?, ?, 1, ?)`,
    args: [
      id,
      options.userId ?? TEST_USER,
      mailboxId,
      options.folder ?? 'inbox',
      TEST_PROVIDER,
      `pm_${id}`,
      `<${id}@example.com>`,
      JSON.stringify(options.to ?? ['inbox@t.local']),
      options.cc ? JSON.stringify(options.cc) : null,
      options.replyTo ? JSON.stringify(options.replyTo) : null,
      options.subject ?? '测试邮件',
      AT,
    ],
  })
  await client.execute({
    sql: `INSERT INTO message_body (message_id, html_sanitized, text_body, headers_json)
          VALUES (?, ?, ?, ?)`,
    args: [
      id,
      options.html ?? null,
      options.text ?? '你好，这是一封测试邮件。',
      JSON.stringify({ 'message-id': `<${id}@example.com>` }),
    ],
  })
}

describe('EML 导出', () => {
  it('生成 RFC 822 头、UTF-8 主题与正文', async () => {
    await addMailbox(MAILBOX)
    await addMessage('m1', MAILBOX, {
      subject: '中文主题',
      text: '正文内容',
      html: '<p>正文内容</p>',
      replyTo: ['Support <support@example.com>'],
    })

    const result = await buildEml(TEST_USER, 'm1')
    expect(result.filename).toBe('中文主题.eml')
    expect(result.content).toContain('From: Alice <alice@example.com>')
    expect(result.content).toContain('Subject: =?UTF-8?B?5Lit5paH5Li76aKY?=')
    expect(result.content).toContain('Reply-To: Support <support@example.com>')
    expect(result.content).toContain('Content-Type: multipart/alternative')
    expect(result.content).toContain(Buffer.from('正文内容').toString('base64'))
  })

  it('别人的邮件导出为 404', async () => {
    await addMailbox(OTHER_MAILBOX, OTHER_USER)
    await addMessage('m_other', OTHER_MAILBOX, { userId: OTHER_USER })
    await expect(buildEml(TEST_USER, 'm_other')).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  it('未转存附件省略，并写入导出说明', async () => {
    await addMailbox(MAILBOX)
    await addMessage('m2', MAILBOX)
    await client.execute({
      sql: `INSERT INTO attachment (id, message_id, filename, content_type, size, storage_key)
            VALUES ('att1', 'm2', 'a.txt', 'text/plain', 3, 'attachments/m2/att1')`,
    })

    const result = await buildEml(TEST_USER, 'm2')
    expect(result.omittedAttachments).toBe(1)
    expect(result.content).toContain(
      'X-ASMS2-Export-Note: 1 attachment(s) omitted',
    )
  })
})

describe('MBOX 导出', () => {
  it('按 From 分隔、包含多封邮件并支持文件夹过滤', async () => {
    await addMailbox(MAILBOX)
    await addMessage('m1', MAILBOX, { subject: '第一封' })
    await addMessage('m2', MAILBOX, { subject: '第二封', folder: 'archive' })
    await addMessage('m3', MAILBOX, { subject: '回收站', folder: 'trash' })

    const all = await buildMbox(TEST_USER, MAILBOX, 'all')
    expect(all.count).toBe(2)
    expect(all.content.match(/^From alice@example\.com /gm)).toHaveLength(2)
    expect(all.content).toContain('Subject: =?UTF-8?B?56ys5LiA5bCB?=')
    expect(all.content).not.toContain('回收站')

    const inbox = await buildMbox(TEST_USER, MAILBOX, 'inbox')
    expect(inbox.count).toBe(1)
    expect(inbox.content).toContain('X-ASMS2-Folder: inbox')
  })

  it('别人的邮箱导出被拒绝', async () => {
    await addMailbox(OTHER_MAILBOX, OTHER_USER)
    await expect(buildMbox(TEST_USER, OTHER_MAILBOX, 'all')).rejects.toThrow()
  })
})
