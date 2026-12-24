/**
 * Cloudflare Email Routing 端到端链路测试（本地闭环，无需真实 CF 账号）。
 *
 * 直接执行 `buildCloudflareWorkerCode()` 生成的 Worker JS：构造 Cloudflare `email`
 * 事件对象，拦截 Worker 发出的 `fetch` 请求（含真实 HMAC 签名头），把请求原文原样
 * 交给服务端 `processWebhook` → `cloudflareProvider.verifyWebhook` → `ingestInbound`。
 */
import { webcrypto } from 'node:crypto'
import vm from 'node:vm'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  TEST_USER,
  client,
  insertFixture,
  setupTestDb,
  truncate,
} from '../setup/db'

const { buildCloudflareWorkerCode, CLOUDFLARE_WORKER_MAX_RAW_BYTES } =
  await import('#/server/providers/cloudflare-worker')
const { processWebhook } = await import('#/server/webhooks/process')
const { encryptSecret } = await import('#/server/crypto/secret-box')

const PROVIDER_ID = 'p_cloudflare_e2e'
const DOMAIN_ID = 'd_cloudflare_e2e'
const DOMAIN_HOST = 'cfmail.example.test'
const ENDPOINT_ID = 'we_cloudflare_e2e'
const SECRET = 'cf-e2e-signing-secret-0123456789'
const WEBHOOK_URL = `https://asms.example.test/api/webhooks/cloudflare/${ENDPOINT_ID}`

interface CapturedRequest {
  url: string
  body: string
  headers: Record<string, string>
}

type WorkerModule = {
  email: (
    message: {
      rawSize: number
      raw: Uint8Array
      from: string
      to: string
      headers: Headers
      setReject: (reason: string) => void
    },
    env: Record<string, string | undefined>,
  ) => Promise<void>
}

interface RunWorkerOptions {
  rawMime: string
  envelopeTo: string
  secret?: string
  messageId?: string
  rawSize?: number
}

/** 剥离 ESM export 语法后在独立 VM 中执行真实生成的 Worker 脚本 */
async function runWorker(options: RunWorkerOptions): Promise<{
  requests: CapturedRequest[]
  rejected: string[]
}> {
  const requests: CapturedRequest[] = []
  const rejected: string[] = []
  const context = vm.createContext({
    TextEncoder,
    Uint8Array,
    Response,
    Headers,
    btoa,
    crypto: webcrypto,
    fetch: async (
      url: string,
      init: { headers: Record<string, string>; body: string },
    ) => {
      requests.push({ url, body: init.body, headers: init.headers })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
  })
  const script = `(function () { ${buildCloudflareWorkerCode(WEBHOOK_URL).replace('export default', 'return')} })()`
  const worker = vm.runInContext(script, context) as WorkerModule

  const rawBytes = new TextEncoder().encode(options.rawMime)
  await worker.email(
    {
      rawSize: options.rawSize ?? rawBytes.byteLength,
      raw: rawBytes,
      from: 'sender@external.example.com',
      to: options.envelopeTo,
      headers: new Headers(
        options.messageId ? { 'message-id': options.messageId } : {},
      ),
      setReject: (reason) => rejected.push(reason),
    },
    { ASMS_WEBHOOK_SECRET: options.secret ?? SECRET },
  )
  return { requests, rejected }
}

const rawEmail = (toHeader: string) =>
  [
    'From: Sender <sender@external.example.com>',
    `To: ${toHeader}`,
    `Cc: CcUser <ccuser@${DOMAIN_HOST}>`,
    'Subject: Cloudflare E2E',
    'Date: Wed, 24 Dec 2026 10:00:00 +0800',
    'Message-ID: <e2e-msg-1@example.test>',
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>验证码 <b>482917</b></p><script>alert(1)</script>',
    '',
  ].join('\r\n')

beforeAll(async () => {
  await setupTestDb()
  await client.execute({
    sql: `INSERT INTO provider_config (id, kind, label, status, api_key_enc)
          VALUES (?, 'cloudflare', 'CF E2E', 'active', ?)
          ON CONFLICT (id) DO UPDATE SET kind = 'cloudflare', status = 'active', api_key_enc = excluded.api_key_enc`,
    args: [PROVIDER_ID, encryptSecret('')],
  })
  await insertFixture('domain', {
    id: DOMAIN_ID,
    hostname: DOMAIN_HOST,
    provider_config_id: PROVIDER_ID,
    status: 'verified',
    receiving_enabled: 1,
    allow_temp_create: 1,
    allow_permanent_create: 1,
  })
  await client.execute({
    sql: `INSERT INTO webhook_endpoint (id, provider_config_id, label, enabled, signing_secret_enc, created_at)
          VALUES (?, ?, 'CF E2E', 1, ?, unixepoch())
          ON CONFLICT (id) DO UPDATE SET enabled = 1, signing_secret_enc = excluded.signing_secret_enc`,
    args: [ENDPOINT_ID, PROVIDER_ID, encryptSecret(SECRET)],
  })
})

beforeEach(async () => {
  await truncate(
    'webhook_event',
    'attachment',
    'message_body',
    'message_fts',
    'message',
    'unrouted_message',
    'mailbox',
  )
})

async function insertMailbox(
  id: string,
  localPart: string,
  kind: 'temp' | 'permanent',
) {
  await client.execute({
    sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, 'active', ${kind === 'temp' ? 'unixepoch() + 3600' : 'NULL'})`,
    args: [
      id,
      TEST_USER,
      DOMAIN_ID,
      localPart,
      `${localPart}@${DOMAIN_HOST}`,
      kind,
    ],
  })
}

describe('Cloudflare Worker → Webhook → 入库 端到端', () => {
  it('真实 Worker 签名请求通过验签、解析 MIME、净化 HTML 并让别名邮箱永久保留，CC 不混入 to_json', async () => {
    await insertMailbox('mb_cf_alias', 'aliasone', 'temp')
    await insertMailbox('mb_cf_cc', 'ccuser', 'permanent')

    const { requests, rejected } = await runWorker({
      rawMime: rawEmail(`aliasone@${DOMAIN_HOST}`),
      envelopeTo: `aliasone@${DOMAIN_HOST}`,
    })
    expect(rejected).toEqual([])
    expect(requests).toHaveLength(1)
    const request = requests[0]
    expect(request.url).toBe(WEBHOOK_URL)

    const res = await processWebhook({
      providerKind: 'cloudflare',
      endpointId: ENDPOINT_ID,
      rawBody: request.body,
      headers: request.headers,
    })
    expect(res.events).toBe(1)
    expect(res.results[0]).toMatchObject({
      outcome: { status: 'stored' },
    })

    const msg = (
      await client.execute(
        'SELECT mailbox_id, subject, to_json, cc_json FROM message',
      )
    ).rows[0]
    expect(msg.mailbox_id).toBe('mb_cf_alias')
    expect(msg.subject).toBe('Cloudflare E2E')
    // 信封收件人 aliasone 在 to 中；抄送人 ccuser 只在 cc_json，不在 to_json
    expect(JSON.parse(String(msg.to_json))).toEqual([`aliasone@${DOMAIN_HOST}`])
    expect(JSON.parse(String(msg.cc_json))).toEqual([`ccuser@${DOMAIN_HOST}`])

    const body = (
      await client.execute('SELECT html_sanitized FROM message_body')
    ).rows[0]
    expect(String(body.html_sanitized)).toContain('482917')
    expect(String(body.html_sanitized)).not.toContain('<script')

    const box = (
      await client.execute(
        "SELECT retained_at, expires_at FROM mailbox WHERE id = 'mb_cf_alias'",
      )
    ).rows[0]
    expect(box.retained_at).not.toBeNull()
    expect(box.expires_at).toBeNull()

    // 同一 Worker 请求重投：命中 webhook_event 去重，不重复入库
    const replay = await processWebhook({
      providerKind: 'cloudflare',
      endpointId: ENDPOINT_ID,
      rawBody: request.body,
      headers: request.headers,
    })
    expect(replay.results[0]).toEqual({ duplicate: true })
    const countRows = await client.execute('SELECT count(*) AS c FROM message')
    expect(Number(countRows.rows[0].c)).toBe(1)
  })

  it('Worker 密钥与本站端点密钥不一致时验签失败，不写事件表', async () => {
    const { requests } = await runWorker({
      rawMime: rawEmail(`nobody@${DOMAIN_HOST}`),
      envelopeTo: `nobody@${DOMAIN_HOST}`,
      secret: 'wrong-secret-value',
    })
    expect(requests).toHaveLength(1)

    await expect(
      processWebhook({
        providerKind: 'cloudflare',
        endpointId: ENDPOINT_ID,
        rawBody: requests[0].body,
        headers: requests[0].headers,
      }),
    ).rejects.toMatchObject({ code: 'invalid_signature' })
    const rows = await client.execute('SELECT count(*) AS c FROM webhook_event')
    expect(Number(rows.rows[0].c)).toBe(0)
  })

  it('超过 Worker 大小上限的邮件由 Worker setReject，不发起 HTTP 请求', async () => {
    const { requests, rejected } = await runWorker({
      rawMime: 'tiny',
      envelopeTo: `aliasone@${DOMAIN_HOST}`,
      rawSize: CLOUDFLARE_WORKER_MAX_RAW_BYTES + 1,
    })
    expect(requests).toEqual([])
    expect(rejected).toEqual(['Message too large for asms2'])
  })
})
