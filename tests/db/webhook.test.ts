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

const { processWebhook } = await import('#/server/webhooks/process')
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
  to = 'inbox@t.local',
) {
  return JSON.stringify({
    eventId,
    type: 'email.received',
    kind: 'inbound',
    data: {
      providerMessageId,
      from: 'alice@example.com',
      to: [to],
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
    const ev = (await client.execute('SELECT status FROM webhook_event'))
      .rows[0]
    expect(ev.status).toBe('processed')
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
