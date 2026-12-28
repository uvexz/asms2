import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import type * as Providers from '#/server/providers'
import { createFakeProvider } from '../setup/fake-provider'
import {
  TEST_DOMAIN,
  TEST_PROVIDER,
  TEST_USER,
  client,
  insertFixture,
  setupTestDb,
  truncate,
} from '../setup/db'

const fake = vi.hoisted(() => ({
  current: null as ReturnType<typeof createFakeProvider> | null,
}))

vi.mock('#/server/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof Providers>()
  return { ...actual, getProvider: () => fake.current!.provider }
})

const { updateMessage, getMessage, listMessages, listThread } =
  await import('#/server/mail/message')
const { listMailboxes, getMailboxOrThrow } =
  await import('#/server/mail/mailbox')
const { sendMail } = await import('#/server/mail/send')
const { decideSpamForUser, saveSpamFilter } = await import('#/server/mail/spam')
const { ingestInbound } = await import('#/server/mail/ingest')
const { notifyInboundPush } = await import('#/server/push/notify')
const { encryptSecret } = await import('#/server/crypto/secret-box')
const { getLevelsCache } = await import('#/server/levels')

const user = {
  id: TEST_USER,
  email: 'test@example.com',
  name: 'test',
  role: 'user',
}

function instrumentClient() {
  const origExecute = client.execute.bind(client)
  const origBatch = client.batch.bind(client)
  const sqls: string[] = []
  let executeCalls = 0
  let batchCalls = 0

  client.execute = (async (stmt: unknown) => {
    executeCalls += 1
    sqls.push(
      typeof stmt === 'string' ? stmt : String((stmt as { sql: string }).sql),
    )
    return origExecute(stmt as Parameters<typeof origExecute>[0])
  })

  client.batch = (async (stmts: unknown, ...rest: unknown[]) => {
    batchCalls += 1
    for (const stmt of stmts as { sql?: string }[]) {
      sqls.push(stmt.sql ?? '')
    }
    return (origBatch as (...args: unknown[]) => unknown)(stmts, ...rest)
  }) as unknown as typeof client.batch

  return {
    sqls,
    roundTrips: () => executeCalls + batchCalls,
    restore: () => {
      client.execute = origExecute
      client.batch = origBatch
    },
  }
}

beforeAll(async () => {
  await setupTestDb()
  await client.execute({
    sql: "UPDATE provider_config SET status = 'active', kind = 'resend', api_key_enc = ? WHERE id = ?",
    args: [encryptSecret('fake_key'), TEST_PROVIDER],
  })
  await client.execute({
    sql: "UPDATE domain SET status = 'verified', sending_enabled = 1, receiving_enabled = 1 WHERE id = ?",
    args: [TEST_DOMAIN],
  })
})

beforeEach(async () => {
  fake.current = createFakeProvider()
  await client.execute('DROP TRIGGER IF EXISTS fail_spam_decision_insert')
  await truncate(
    'spam_decision',
    'spam_filter',
    'push_channel',
    'outbound_request',
    'daily_usage',
    'attachment',
    'message_body',
    'message',
    'mailbox_quota',
  )
  await client.execute('DELETE FROM mailbox')
  await client.execute('DELETE FROM user_activity')
  await client.execute({
    sql: 'UPDATE user SET send_limit = 10, level_id = NULL WHERE id = ?',
    args: [TEST_USER],
  })
  await client.execute({
    sql: "UPDATE user_level SET allow_send = 1, allow_send_attachments = 1 WHERE id = 'default'",
  })
  await getLevelsCache(true)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function addBox(id: string, kind: 'permanent' | 'agent' = 'agent') {
  await insertFixture('mailbox', {
    id,
    user_id: TEST_USER,
    domain_id: TEST_DOMAIN,
    local_part: id,
    address: `${id}@t.local`,
    kind,
    status: 'active',
  })
}

async function addMsg(
  id: string,
  mailboxId: string,
  opts: { threadKey?: string; isRead?: number; headers?: string } = {},
) {
  await client.execute({
    sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id, from_address, to_json, thread_key, is_read, received_at)
          VALUES (?, ?, ?, 'inbound', 'inbox', ?, 'a@example.com', '[]', ?, ?, unixepoch())`,
    args: [
      id,
      TEST_USER,
      mailboxId,
      TEST_PROVIDER,
      opts.threadKey ?? null,
      opts.isRead ?? 0,
    ],
  })
  await client.execute({
    sql: `INSERT INTO message_body (message_id, text_body, headers_json) VALUES (?, 'body text', ?)`,
    args: [id, opts.headers ?? '{"x-test":"1"}'],
  })
}

describe('P1 远程数据库往返优化', () => {
  it('带 Agent 作用域的 updateMessage 一次 batch 完成更新和未读数，越界仍返回 403/404', async () => {
    await addBox('mb_ag', 'agent')
    await addBox('mb_pm', 'permanent')
    await addMsg('m_ag1', 'mb_ag')
    await addMsg('m_ag2', 'mb_ag')
    await addMsg('m_pm1', 'mb_pm')

    const spy = instrumentClient()
    try {
      const res = await updateMessage(
        TEST_USER,
        'm_ag1',
        { isRead: true },
        { mailboxKind: 'agent' },
      )
      expect(res.unreadCount).toBe(1)
      expect(spy.roundTrips()).toBe(1)
    } finally {
      spy.restore()
    }

    await expect(
      updateMessage(
        TEST_USER,
        'm_pm1',
        { isRead: true },
        { mailboxKind: 'agent' },
      ),
    ).rejects.toMatchObject({ status: 403 })

    await expect(
      updateMessage(
        TEST_USER,
        'm_missing',
        { isRead: true },
        { mailboxKind: 'agent' },
      ),
    ).rejects.toMatchObject({ status: 404 })

    // 普通无 scope 更新（面板用）仍正常
    const panelRes = await updateMessage(TEST_USER, 'm_pm1', { isRead: true })
    expect(panelRes.unreadCount).toBe(0)
  })

  it('getMessage 合并附件查询进一次 batch，且默认不把 headers_json 列拖出来', async () => {
    await addBox('mb_h', 'agent')
    await addMsg('m_h1', 'mb_h', { headers: '{"x-long":"value"}' })

    const spy = instrumentClient()
    try {
      const detail = await getMessage(TEST_USER, 'm_h1')
      expect(detail.text).toBe('body text')
      expect(detail).not.toHaveProperty('headers')
      expect(spy.roundTrips()).toBe(1)
      const selectPrefix = spy.sqls[0].split(' from ')[0]
      expect(selectPrefix).not.toContain('"message_body"."headers_json"')
    } finally {
      spy.restore()
    }

    const withHeaders = await getMessage(TEST_USER, 'm_h1', {
      includeHeaders: true,
    })
    expect(withHeaders.headers).toEqual({ 'x-long': 'value' })
  })

  it('listMailboxes 与 listThread 各自合并为更少的远程往返', async () => {
    await addBox('mb_l1', 'agent')
    await addBox('mb_l2', 'agent')
    await addMsg('m_l1', 'mb_l1', { threadKey: 't1' })
    await addMsg('m_l2', 'mb_l1', { threadKey: 't1', isRead: 1 })

    const spy = instrumentClient()
    try {
      const boxes = await listMailboxes(TEST_USER, 0, { kind: 'agent' })
      expect(boxes).toHaveLength(2)
      expect(boxes[0].unreadCount).toBeGreaterThanOrEqual(0)
      expect(spy.roundTrips()).toBe(1)
    } finally {
      spy.restore()
    }

    const spy2 = instrumentClient()
    try {
      const thread = await listThread(TEST_USER, 'm_l1')
      expect(thread.total).toBe(2)
      expect(thread.items).toHaveLength(2)
      expect(spy2.roundTrips()).toBe(2) // base threadKey 一次 + count/items batch 一次
    } finally {
      spy2.restore()
    }
  })

  it('listMessages 在 mailboxChecked 时不做空结果二次查箱', async () => {
    await addBox('mb_empty', 'agent')
    const res = await listMessages(TEST_USER, {
      mailboxId: 'mb_empty',
      folder: 'inbox',
      mailboxChecked: true,
    })
    expect(res.items).toEqual([])

    // 未传 mailboxChecked 时仍保留原有「邮箱不存在抛 404」行为
    await expect(
      listMessages(TEST_USER, { mailboxId: 'mb_gone', folder: 'inbox' }),
    ).rejects.toMatchObject({ status: 404 })
  })

  it('sendMail 复用预加载 box，支持把活动日志交给 background 托管', async () => {
    await addBox('mb_send_eff', 'permanent')
    const box = await getMailboxOrThrow(TEST_USER, 'mb_send_eff')

    const tasks: Promise<unknown>[] = []
    const res = await sendMail(
      user,
      {
        fromMailboxId: 'mb_send_eff',
        to: 'bob@example.com',
        text: 'hello',
        idempotencyKey: 'eff-send-key-1',
      },
      {
        box,
        background: (task) => {
          tasks.push(task)
        },
      },
    )
    expect(res.providerMessageId).toBeTruthy()
    await Promise.all(tasks)
    const act = await client.execute(
      "SELECT count(*) AS c FROM user_activity WHERE action = 'mail.send'",
    )
    expect(Number(act.rows[0]?.c)).toBe(1)
  })

  it('decideSpamForUser collectStatement 不立即写库；ingest 日志写入失败也不回滚邮件', async () => {
    const collectSpy = vi.fn()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              model: 'm',
              answers: { spam: { type: 'noul', noul: 0.9 } },
            }),
          ),
      ),
    )
    await saveSpamFilter(TEST_USER, {
      enabled: true,
      baseUrl: 'https://api.typesafe.test/v1',
      model: 'm',
      action: 'spam',
      apiKey: 'sk-test-1234',
    })

    const action = await decideSpamForUser(
      TEST_USER,
      { from: 's@example.com', fromName: null, subject: 's', text: 't' },
      { collectStatement: collectSpy },
    )
    expect(action).toBe('spam')
    expect(collectSpy).toHaveBeenCalledTimes(1)
    expect(
      Number(
        (await client.execute('SELECT count(*) AS c FROM spam_decision'))
          .rows[0]?.c,
      ),
    ).toBe(0)

    // ingest 场景：正常批量落决策记录
    await addBox('mb_spam_ing', 'permanent')
    await client.execute({
      sql: 'UPDATE domain SET provider_config_id = ? WHERE id = ?',
      args: [TEST_PROVIDER, TEST_DOMAIN],
    })
    const mkData = (pmid: string) => ({
      providerMessageId: pmid,
      from: 's@example.com',
      to: ['mb_spam_ing@t.local'],
      subject: 's',
      content: {
        text: 'hello',
        headers: {},
      },
    })
    const r1 = await ingestInbound({
      providerConfigId: TEST_PROVIDER,
      provider: fake.current!.provider,
      runtime: { apiKey: 'x' },
      data: mkData('ing_eff_1'),
    })
    expect(r1.status).toBe('stored')
    expect(
      Number(
        (await client.execute('SELECT count(*) AS c FROM spam_decision'))
          .rows[0]?.c,
      ),
    ).toBe(1)

    // 人为制造 spam_decision 写入失败：邮件主批次仍然成功
    await client.execute(`
      CREATE TRIGGER fail_spam_decision_insert
      BEFORE INSERT ON spam_decision
      BEGIN SELECT RAISE(ABORT, 'forced spam log failure'); END;
    `)
    try {
      const r2 = await ingestInbound({
        providerConfigId: TEST_PROVIDER,
        provider: fake.current!.provider,
        runtime: { apiKey: 'x' },
        data: mkData('ing_eff_2'),
      })
      expect(r2.status).toBe('stored')
      const msgs = await client.execute({
        sql: "SELECT count(*) AS c FROM message WHERE provider_message_id = 'ing_eff_2'",
      })
      expect(Number(msgs.rows[0]?.c)).toBe(1)
    } finally {
      await client.execute('DROP TRIGGER IF EXISTS fail_spam_decision_insert')
    }
  })

  it('notifyInboundPush 传入上下文时不再回查 message / message_body', async () => {
    await addBox('mb_push_ctx', 'agent')
    const spy = instrumentClient()
    try {
      const n = await notifyInboundPush('any_message_id', {
        messageId: 'any_message_id',
        userId: TEST_USER,
        folder: 'inbox',
        kind: 'agent',
        address: 'mb_push_ctx@t.local',
        fromName: null,
        fromAddress: 'a@example.com',
        subject: 'hi',
        snippet: 'hi',
        receivedAtMs: Date.now(),
        banned: false,
        emailVerified: true,
        levelId: null,
        mailboxLimit: null,
        sendLimit: null,
        bodyPrefix: 'hi',
      })
      expect(n).toBe(0)
      expect(spy.roundTrips()).toBe(1) // 仅查 push_channel
      expect(spy.sqls.some((s) => s.includes('"message_body"'))).toBe(false)
    } finally {
      spy.restore()
    }
  })
})
