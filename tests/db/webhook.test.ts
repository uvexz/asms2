import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeProvider } from '../setup/fake-provider'
import type * as Providers from '#/server/providers'
import {
  TEST_DOMAIN,
  TEST_PROVIDER,
  TEST_USER,
  client,
  insertFixture,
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

const { processWebhook, recordOversizeWebhook } =
  await import('#/server/webhooks/process')
const { encryptSecret } = await import('#/server/crypto/secret-box')

const ENDPOINT = 'we_test'
const MAILBOX = 'mb_in'

beforeAll(async () => {
  await setupTestDb()
  await client.execute({
    sql: "UPDATE provider_config SET kind = 'resend', status = 'active', api_key_enc = ? WHERE id = ?",
    args: [encryptSecret('fake_key'), TEST_PROVIDER],
  })
  await client.execute({
    sql: "UPDATE domain SET status = 'verified', receiving_enabled = 1 WHERE id = ?",
    args: [TEST_DOMAIN],
  })
  await insertFixture('webhook_endpoint', {
    id: ENDPOINT,
    provider_config_id: TEST_PROVIDER,
    enabled: 1,
    signing_secret_enc: encryptSecret('whsec_test'),
  })
  await client.execute({
    sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
          VALUES (?, ?, ?, 'inbox', 'inbox@t.local', 'permanent', 'active')`,
    args: [MAILBOX, TEST_USER, TEST_DOMAIN],
  })
})

beforeEach(async () => {
  fake.current = createFakeProvider()
  await truncate(
    'webhook_event',
    'attachment',
    'message_body',
    'message',
    'unrouted_message',
  )
})

function inbound(
  eventId: string,
  providerMessageId: string,
  to: string | string[] = 'inbox@t.local',
) {
  return JSON.stringify({
    eventId,
    type: 'email.received',
    kind: 'inbound',
    data: {
      providerMessageId,
      from: 'alice@example.com',
      to: Array.isArray(to) ? to : [to],
      subject: 'hello',
    },
  })
}

const deliver = (rawBody: string, sig = 'ok') =>
  processWebhook({
    providerKind: 'resend',
    endpointId: ENDPOINT,
    rawBody,
    headers: { 'x-test-sig': sig },
  })

async function count(table: string) {
  const r = await client.execute(`SELECT count(*) AS n FROM "${table}"`)
  return Number(r.rows[0]?.n)
}

describe('Webhook 处理', () => {
  it('验签失败直接抛错，不写事件表', async () => {
    await expect(deliver(inbound('e0', 'pm0'), 'bad')).rejects.toThrow()
    expect(await count('webhook_event')).toBe(0)
  })

  it('入站邮件入库并标记 processed', async () => {
    await deliver(inbound('e1', 'pm1'))
    expect(await count('message')).toBe(1)
    const ev = (
      await client.execute(
        'SELECT status, outcome, payload_json FROM webhook_event',
      )
    ).rows[0]
    expect(ev.status).toBe('processed')
    const outcome = JSON.parse(String(ev.outcome)) as {
      status: string
      messageId: string
    }
    expect(outcome.status).toBe('stored')
    expect(outcome.messageId).toBeTruthy()
    // 诊断快照保留发件/主题等摘要供后台日志展示
    const snapshot = JSON.parse(String(ev.payload_json)) as {
      data: { from: string; subject: string }
    }
    expect(snapshot.data.from).toBe('alice@example.com')
    expect(snapshot.data.subject).toBe('hello')
  })

  it('未投递入站事件记录 unrouted 结果与原因', async () => {
    await deliver(inbound('e_unr', 'pm_unr', 'nobody@t.local'))
    const ev = (
      await client.execute('SELECT status, outcome FROM webhook_event')
    ).rows[0]
    expect(ev.status).toBe('processed')
    expect(JSON.parse(String(ev.outcome))).toEqual({
      status: 'unrouted',
      reason: 'unknown',
    })
  })

  it('出站状态事件记录回写结果；找不到本地邮件时记录 message_not_found 与完成时间', async () => {
    const deliveredBody = JSON.stringify({
      eventId: 'e_st1',
      type: 'email.delivered',
      kind: 'status',
      data: { providerMessageId: 'pm_missing_out', status: 'delivered' },
    })
    await deliver(deliveredBody)
    const ev = (
      await client.execute(
        "SELECT status, error, outcome, processed_at FROM webhook_event WHERE provider_event_id = 'e_st1'",
      )
    ).rows[0]
    expect(ev.status).toBe('ignored')
    expect(ev.error).toBe('message_not_found')
    expect(ev.processed_at).not.toBeNull()
    expect(JSON.parse(String(ev.outcome))).toEqual({
      status: 'ignored',
      reason: 'message_not_found',
    })

    // 已存在的出站邮件：状态正常回写
    await client.execute({
      sql: `INSERT INTO message (id, user_id, mailbox_id, provider_config_id, provider_message_id, direction, from_address, to_json, subject, status, received_at)
            VALUES ('msg_out1', ?, ?, ?, 'pm_out_ok', 'outbound', 'inbox@t.local', '["to@x.com"]', 'hi', 'sent', unixepoch())`,
      args: [TEST_USER, MAILBOX, TEST_PROVIDER],
    })
    const okBody = JSON.stringify({
      eventId: 'e_st2',
      type: 'email.delivered',
      kind: 'status',
      data: { providerMessageId: 'pm_out_ok', status: 'delivered' },
    })
    await deliver(okBody)
    const okEv = (
      await client.execute(
        "SELECT status, outcome FROM webhook_event WHERE provider_event_id = 'e_st2'",
      )
    ).rows[0]
    expect(okEv.status).toBe('processed')
    expect(JSON.parse(String(okEv.outcome))).toEqual({
      status: 'updated',
      mailStatus: 'delivered',
    })
  })

  it('无关事件忽略时记录 event_kind_ignored 结果', async () => {
    const body = JSON.stringify({
      eventId: 'e_ign1',
      type: 'email.opened',
      kind: 'ignored',
      data: { email_id: 'x' },
    })
    await deliver(body)
    const ev = (
      await client.execute('SELECT status, outcome FROM webhook_event')
    ).rows[0]
    expect(ev.status).toBe('ignored')
    expect(JSON.parse(String(ev.outcome))).toEqual({
      status: 'ignored',
      reason: 'event_kind_ignored',
    })
  })

  it('同一事件重投只入库一次', async () => {
    await deliver(inbound('e2', 'pm2'))
    const again = await deliver(inbound('e2', 'pm2'))
    expect(again.results[0]).toMatchObject({ duplicate: true })
    expect(await count('message')).toBe(1)
    expect(await count('webhook_event')).toBe(1)
  })

  it('并发重投同一事件只入库一次', async () => {
    await Promise.allSettled(
      Array.from({ length: 5 }, () => deliver(inbound('e3', 'pm3'))),
    )
    expect(await count('message')).toBe(1)
  })

  it('不同事件 ID 但同一封邮件 → 按 providerMessageId 去重', async () => {
    await deliver(inbound('e4a', 'pm4'))
    await deliver(inbound('e4b', 'pm4'))
    expect(await count('message')).toBe(1)
  })

  it('未知收件地址进 unrouted，不入邮件表', async () => {
    await deliver(inbound('e5', 'pm5', 'nobody@t.local'))
    expect(await count('message')).toBe(0)
    expect(await count('unrouted_message')).toBe(1)
  })

  it('排在前面但已过期的别名邮箱不阻挡后面的有效收件人', async () => {
    await client.execute({
      sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status, expires_at)
            VALUES ('mb_exp_first', ?, ?, 'expfirst1', 'expfirst1@t.local', 'temp', 'active', unixepoch() - 60)`,
      args: [TEST_USER, TEST_DOMAIN],
    })

    const res = await deliver(
      inbound('e5_exp', 'pm5_exp', ['expfirst1@t.local', 'inbox@t.local']),
    )
    expect(res.results[0]).toMatchObject({ outcome: { status: 'stored' } })
    const row = (
      await client.execute(
        `SELECT mailbox_id, to_json FROM message WHERE provider_message_id = 'pm5_exp'`,
      )
    ).rows[0]
    expect(row.mailbox_id).toBe(MAILBOX)
    expect(JSON.parse(String(row.to_json))).toEqual([
      'expfirst1@t.local',
      'inbox@t.local',
    ])
    // 未投给过期别名，它不能被保留
    const expiredRow = (
      await client.execute(
        `SELECT retained_at FROM mailbox WHERE id = 'mb_exp_first'`,
      )
    ).rows[0]
    expect(expiredRow.retained_at).toBeNull()
  })

  it('排在前面但被停用的邮箱不阻挡后面的有效收件人', async () => {
    await client.execute({
      sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
            VALUES ('mb_disabled_first', ?, ?, 'disabledfirst', 'disabledfirst@t.local', 'permanent', 'disabled')`,
      args: [TEST_USER, TEST_DOMAIN],
    })

    await deliver(
      inbound('e5_dis', 'pm5_dis', ['disabledfirst@t.local', 'inbox@t.local']),
    )
    const row = (
      await client.execute(
        `SELECT mailbox_id FROM message WHERE provider_message_id = 'pm5_dis'`,
      )
    ).rows[0]
    expect(row.mailbox_id).toBe(MAILBOX)
  })

  it('所有命中的候选都不可投递时返回第一个候选的 unrouted 原因', async () => {
    await client.execute({
      sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status, expires_at)
            VALUES ('mb_exp_only', ?, ?, 'exponly1', 'exponly1@t.local', 'temp', 'active', unixepoch() - 60)`,
      args: [TEST_USER, TEST_DOMAIN],
    })
    await client.execute({
      sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
            VALUES ('mb_dis_only', ?, ?, 'disconly1', 'disconly1@t.local', 'permanent', 'disabled')`,
      args: [TEST_USER, TEST_DOMAIN],
    })

    const res = await deliver(
      inbound('e5_none', 'pm5_none', ['exponly1@t.local', 'disconly1@t.local']),
    )
    expect(res.results[0]).toMatchObject({
      outcome: { status: 'unrouted', reason: 'expired' },
    })
    expect(await count('message')).toBe(0)
    const unrouted = (
      await client.execute(
        `SELECT reason FROM unrouted_message WHERE provider_message_id = 'pm5_none'`,
      )
    ).rows[0]
    expect(unrouted.reason).toBe('expired')
  })

  it('URL 中的服务商类型与端点不一致 → 400', async () => {
    await expect(
      processWebhook({
        providerKind: 'plunk',
        endpointId: ENDPOINT,
        rawBody: inbound('e6', 'pm6'),
        headers: { 'x-test-sig': 'ok' },
      }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('超限请求写 failed 事件留痕，便于后台排查', async () => {
    await recordOversizeWebhook({
      providerKind: 'resend',
      endpointId: ENDPOINT,
      headers: { 'x-request-id': 'too-big-1' },
      contentLength: 6_000_000,
    })
    const ev = (
      await client.execute(
        'SELECT status, error, type FROM webhook_event LIMIT 1',
      )
    ).rows[0]
    expect(ev).toMatchObject({
      status: 'failed',
      error: 'payload_too_large',
      type: 'inbound',
    })
  })

  it('超限记录不会为不匹配的服务商类型落库', async () => {
    await recordOversizeWebhook({
      providerKind: 'plunk',
      endpointId: ENDPOINT,
      headers: {},
      contentLength: 6_000_000,
    })
    expect(await count('webhook_event')).toBe(0)
  })

  it('处理中（未过期 received）的事件重投抛 503 而非返回 duplicate 200', async () => {
    await client.execute({
      sql: `INSERT INTO webhook_event
            (id, endpoint_id, provider_config_id, provider_event_id, type, status, attempts, received_at)
            VALUES ('ev_busy', ?, ?, 'e-busy', 'inbound', 'received', 1, ?)`,
      args: [ENDPOINT, TEST_PROVIDER, Math.floor(Date.now() / 1000)],
    })
    await expect(deliver(inbound('e-busy', 'pm-busy'))).rejects.toMatchObject({
      status: 503,
      code: 'webhook_in_progress',
    })
    const row = (
      await client.execute(
        "SELECT status FROM webhook_event WHERE id = 'ev_busy'",
      )
    ).rows[0]
    expect(row.status).toBe('received')
    expect(await count('message')).toBe(0)
  })

  it('真实并发在途竞态：原请求仍在 ingest 时重投抛 503；原请求成功后重投才返回 duplicate', async () => {
    let releaseGate!: () => void
    let markStarted!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve
    })
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })

    fake.current!.getInbound.mockImplementationOnce(async () => {
      markStarted()
      await gate
      return { html: '<p>slow</p>', text: 'slow', headers: {} }
    })

    const firstPromise = deliver(inbound('e_live', 'pm_live'))
    await started
    try {
      // 原请求仍在处理中：并发重投必须拿到可重试的 503，绝不能拿到 2xx 让发送方删除 spool
      await expect(deliver(inbound('e_live', 'pm_live'))).rejects.toMatchObject(
        { status: 503 },
      )
      expect(await count('message')).toBe(0)
    } finally {
      releaseGate()
    }

    const first = await firstPromise
    expect(first.results[0]).toMatchObject({ outcome: { status: 'stored' } })

    // 原请求已落库并 processed：后续重投可以安全返回 200 duplicate
    const afterDone = await deliver(inbound('e_live', 'pm_live'))
    expect(afterDone.results[0]).toMatchObject({ duplicate: true })
    expect(await count('message')).toBe(1)
  })

  it('超过 5 分钟卡死的 received 事件允许重投重新抢占并处理成功', async () => {
    await client.execute({
      sql: `INSERT INTO webhook_event
            (id, endpoint_id, provider_config_id, provider_event_id, type, status, attempts, received_at)
            VALUES ('ev_stale', ?, ?, 'e-stale', 'inbound', 'received', 1, ?)`,
      args: [ENDPOINT, TEST_PROVIDER, Math.floor(Date.now() / 1000) - 400],
    })
    const res = await deliver(inbound('e-stale', 'pm-stale'))
    expect(res.results[0]).toMatchObject({ outcome: { status: 'stored' } })
    const row = (
      await client.execute(
        "SELECT status, attempts FROM webhook_event WHERE id = 'ev_stale'",
      )
    ).rows[0]
    expect(Number(row.attempts)).toBe(2)
    expect(row.status).toBe('processed')
  })

  it('失败事件达到重投上限后转 ignored，不再无限 5xx', async () => {
    await client.execute({
      sql: `INSERT INTO webhook_event
            (id, endpoint_id, provider_config_id, provider_event_id, type, status, attempts, received_at)
            VALUES ('ev_retry', ?, ?, 'e-retry', 'inbound', 'failed', 10, unixepoch())`,
      args: [ENDPOINT, TEST_PROVIDER],
    })
    const result = await deliver(inbound('e-retry', 'pm-retry'))
    expect(result.results[0]).toMatchObject({ duplicate: true })
    const row = (
      await client.execute(
        "SELECT status, error FROM webhook_event WHERE id = 'ev_retry'",
      )
    ).rows[0]
    expect(row).toMatchObject({ status: 'ignored', error: 'retry_exhausted' })
    const outcomeRow = (
      await client.execute(
        "SELECT outcome FROM webhook_event WHERE id = 'ev_retry'",
      )
    ).rows[0]
    expect(JSON.parse(String(outcomeRow.outcome))).toEqual({
      status: 'ignored',
      reason: 'retry_exhausted',
    })
  })

  it('端点未配置签名密钥 → 401，避免服务商无限重试', async () => {
    await client.execute({
      sql: `INSERT OR IGNORE INTO webhook_endpoint
            (id, provider_config_id, label, enabled, signing_secret_enc)
            VALUES ('we_no_secret', ?, 'no secret', 1, 'garbage')`,
      args: [TEST_PROVIDER],
    })
    await expect(
      processWebhook({
        providerKind: 'resend',
        endpointId: 'we_no_secret',
        rawBody: '{}',
        headers: {},
      }),
    ).rejects.toMatchObject({ status: 401 })
  })

  it('端点不存在 → 404', async () => {
    await expect(
      processWebhook({
        providerKind: 'resend',
        endpointId: 'nope',
        rawBody: '{}',
        headers: {},
      }),
    ).rejects.toMatchObject({ status: 404 })
  })
})
