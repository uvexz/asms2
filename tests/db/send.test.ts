import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeProvider } from '../setup/fake-provider'
import type * as Providers from '#/server/providers'
import {
  TEST_DOMAIN,
  TEST_PROVIDER,
  TEST_USER,
  client,
  setupTestDb,
  truncate,
} from '../setup/db'

type ProvidersModule = typeof Providers

const fake = vi.hoisted(() => ({
  current: null as ReturnType<typeof createFakeProvider> | null,
}))

vi.mock('#/server/providers', async (importOriginal) => {
  const actual = await importOriginal<ProvidersModule>()
  return { ...actual, getProvider: () => fake.current!.provider }
})

const { sendMail, getOutboundRequestStatus, listUncertainSends } =
  await import('#/server/mail/send')
const { listThread } = await import('#/server/mail/message')
const { getLevelsCache } = await import('#/server/levels')
const { ProviderError } = await import('#/server/providers')
const { encryptSecret } = await import('#/server/crypto/secret-box')

const MAILBOX = 'mb_send'
/**
 * 会话对象故意不带 levelId / sendLimit：
 * 额度必须由 sendMail 按 user.id 从数据库解析，调用方漏传字段不能改变实际限额。
 */
const user = {
  id: TEST_USER,
  email: 'test@example.com',
  name: 'test',
  role: 'admin',
}

beforeAll(async () => {
  await setupTestDb()
  await client.execute({
    sql: "UPDATE provider_config SET status = 'active', api_key_enc = ? WHERE id = ?",
    args: [encryptSecret('fake_key'), TEST_PROVIDER],
  })
  await client.execute({
    sql: "UPDATE domain SET status = 'verified', sending_enabled = 1, receiving_enabled = 1 WHERE id = ?",
    args: [TEST_DOMAIN],
  })
  await client.execute({
    sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
          VALUES (?, ?, ?, 'sender', 'sender@t.local', 'permanent', 'active')`,
    args: [MAILBOX, TEST_USER, TEST_DOMAIN],
  })
})

beforeEach(async () => {
  fake.current = createFakeProvider()
  // 个人覆盖值写在数据库里（sendMail 只认这一份），每例重置为 3 封/天
  await client.execute({
    sql: 'UPDATE user SET send_limit = 3, level_id = NULL WHERE id = ?',
    args: [TEST_USER],
  })
  // 默认等级的权限每例复位，避免上一个用例的开关泄漏；改库后强刷等级缓存
  await client.execute(
    "UPDATE user_level SET allow_send = 1, allow_send_attachments = 1 WHERE id = 'default'",
  )
  await client.execute({
    sql: 'UPDATE mailbox SET display_name = NULL WHERE id = ?',
    args: [MAILBOX],
  })
  await getLevelsCache(true)
  await truncate(
    'outbound_request',
    'daily_usage',
    'attachment',
    'message_body',
  )
  await client.execute("DELETE FROM message WHERE direction = 'outbound'")
})

const input = (key: string, subject = 'hi') => ({
  fromMailboxId: MAILBOX,
  idempotencyKey: `test-key-${key}`,
  to: 'bob@example.com',
  subject,
  text: 'hello',
})

async function sentCount() {
  const r = await client.execute(
    'SELECT coalesce(sum(sent_count), 0) AS n FROM daily_usage',
  )
  return Number(r.rows[0]?.n)
}

describe('幂等发送', () => {
  it('同键重放只派发一次、只扣一次额度', async () => {
    const first = await sendMail(user, input('k1'))
    const second = await sendMail(user, input('k1'))
    expect(fake.current!.send).toHaveBeenCalledTimes(1)
    expect(second.replayed).toBe(true)
    expect(second.id).toBe(first.id)
    expect(await sentCount()).toBe(1)
  })

  it('并发同键请求只派发一次', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => sendMail(user, input('k-par'))),
    )
    expect(fake.current!.send).toHaveBeenCalledTimes(1)
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true)
    expect(await sentCount()).toBe(1)
  })

  it('同键不同内容 → 409', async () => {
    await sendMail(user, input('k2', 'a'))
    await expect(sendMail(user, input('k2', 'b'))).rejects.toMatchObject({
      code: 'conflict',
      status: 409,
    })
  })

  it('服务商 429 → 退款，同键重试成功', async () => {
    fake.current!.send.mockRejectedValueOnce(
      new ProviderError('rate', { retryable: true, httpStatus: 429 }),
    )
    await expect(sendMail(user, input('k3'))).rejects.toMatchObject({
      code: 'provider_retryable',
    })
    expect(await sentCount()).toBe(0)

    const ok = await sendMail(user, input('k3'))
    expect(ok.providerMessageId).toBeTruthy()
    expect(fake.current!.send).toHaveBeenCalledTimes(2)
    expect(await sentCount()).toBe(1)
  })

  it('服务商明确拒绝（4xx）→ 退款，同键不再派发', async () => {
    fake.current!.send.mockRejectedValueOnce(
      new ProviderError('bad', { httpStatus: 422 }),
    )
    await expect(sendMail(user, input('k4'))).rejects.toMatchObject({
      code: 'provider_error',
    })
    expect(await sentCount()).toBe(0)
    await expect(sendMail(user, input('k4'))).rejects.toMatchObject({
      code: 'provider_error',
    })
    expect(fake.current!.send).toHaveBeenCalledTimes(1)
  })

  it('5xx/超时 → 结果不确定，额度不退，同键不重复派发', async () => {
    fake.current!.send.mockRejectedValueOnce(
      new ProviderError('down', { retryable: true, httpStatus: 503 }),
    )
    await expect(sendMail(user, input('k5'))).rejects.toMatchObject({
      code: 'send_uncertain',
    })
    expect(await sentCount()).toBe(1)
    await expect(sendMail(user, input('k5'))).rejects.toMatchObject({
      code: 'send_uncertain',
    })
    expect(fake.current!.send).toHaveBeenCalledTimes(1)
  })

  it('uncertain 可按同键查询，且只对当前用户可见', async () => {
    fake.current!.send.mockRejectedValueOnce(
      new ProviderError('down', { retryable: true, httpStatus: 503 }),
    )
    await expect(sendMail(user, input('k-status'))).rejects.toMatchObject({
      code: 'send_uncertain',
    })

    const status = await getOutboundRequestStatus(
      TEST_USER,
      'test-key-k-status',
      MAILBOX,
    )
    expect(status.status).toBe('uncertain')
    expect(status.error).toContain('待确认')

    const pending = await listUncertainSends(TEST_USER)
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({
      mailboxAddress: 'sender@t.local',
      subject: 'hi',
    })

    await expect(
      getOutboundRequestStatus('u_other', 'test-key-k-status', MAILBOX),
    ).rejects.toMatchObject({ code: 'not_found' })
    expect(await listUncertainSends('u_other')).toHaveLength(0)
  })

  it('超出每日上限 → quota_exceeded 且不调服务商', async () => {
    for (const k of ['q1', 'q2', 'q3']) await sendMail(user, input(k))
    await expect(sendMail(user, input('q4'))).rejects.toMatchObject({
      code: 'quota_exceeded',
    })
    expect(fake.current!.send).toHaveBeenCalledTimes(3)
  })
})

describe('等级发件权限', () => {
  it('等级关闭发信 → 403 且不调服务商', async () => {
    await client.execute(
      "UPDATE user_level SET allow_send = 0 WHERE id = 'default'",
    )
    await getLevelsCache(true)
    await expect(sendMail(user, input('nosend'))).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
    })
    expect(fake.current!.send).not.toHaveBeenCalled()
    expect(await sentCount()).toBe(0)
  })

  it('等级关闭发送附件 → 带附件 403，纯文本仍可发', async () => {
    await client.execute(
      "UPDATE user_level SET allow_send_attachments = 0 WHERE id = 'default'",
    )
    await getLevelsCache(true)
    await expect(
      sendMail(user, {
        ...input('noattach'),
        attachments: [
          {
            filename: 'a.txt',
            contentType: 'text/plain',
            content: Buffer.from('hi').toString('base64'),
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 })
    expect(fake.current!.send).not.toHaveBeenCalled()

    const ok = await sendMail(user, input('plain'))
    expect(ok.id).toBeTruthy()
  })
})

describe('发件名', () => {
  it('未配置时使用用户昵称', async () => {
    await sendMail(user, input('name-default'))
    expect(fake.current!.send.mock.calls[0]?.[0].from).toEqual({
      address: 'sender@t.local',
      name: 'test',
    })
  })

  it('配置后使用主邮箱发件名；空白视为未配置', async () => {
    await client.execute({
      sql: 'UPDATE mailbox SET display_name = ? WHERE id = ?',
      args: ['Alice', MAILBOX],
    })
    await sendMail(user, input('name-custom'))
    expect(fake.current!.send.mock.calls[0]?.[0].from.name).toBe('Alice')

    await client.execute({
      sql: 'UPDATE mailbox SET display_name = ? WHERE id = ?',
      args: ['   ', MAILBOX],
    })
    await sendMail(user, input('name-blank'))
    expect(fake.current!.send.mock.calls[1]?.[0].from.name).toBe('test')
  })
})

describe('会话线程', () => {
  it('回复带 In-Reply-To / References，并与原邮件归入同一会话', async () => {
    await client.execute({
      sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id,
            provider_message_id, internet_message_id, thread_key, from_address, to_json, subject, received_at)
            VALUES ('in_parent', ?, ?, 'inbound', 'inbox', ?, 'pm_parent', '<orig@example.com>',
            '<orig@example.com>', 'bob@example.com', '[]', 'hi', unixepoch() - 60)`,
      args: [TEST_USER, MAILBOX, TEST_PROVIDER],
    })
    await sendMail(user, {
      ...input('reply1', 'Re: hi'),
      inReplyTo: 'in_parent',
    })
    const sent = fake.current!.send.mock.calls[0]?.[0]
    expect(sent.headers).toMatchObject({
      'In-Reply-To': '<orig@example.com>',
      References: '<orig@example.com>',
    })
    expect(sent.headers?.['Message-ID']).toMatch(/^<[0-9a-f]{32}@t\.local>$/)

    const thread = await listThread(TEST_USER, 'in_parent')
    expect(thread.items.map((t) => t.direction)).toEqual([
      'inbound',
      'outbound',
    ])
    await client.execute("DELETE FROM message WHERE id = 'in_parent'")
  })

  it('inReplyTo 指向他人邮件时不带会话头', async () => {
    await sendMail(user, { ...input('reply2', 'x'), inReplyTo: 'not_mine' })
    const sent = fake.current!.send.mock.calls[0]?.[0]
    expect(sent.headers?.['In-Reply-To']).toBeUndefined()
  })
})
