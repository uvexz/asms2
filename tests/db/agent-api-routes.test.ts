import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ApiKeyModule from '#/server/auth/api-key'

import { TEST_DOMAIN, TEST_USER, client, setupTestDb } from '../setup/db'

interface MockAuth {
  user: Record<string, unknown>
  mailboxId?: string
  scope: 'agent' | 'full'
}

const currentAuth = vi.hoisted((): { value: MockAuth | null } => ({
  value: null,
}))

const sendMailMock = vi.hoisted(() =>
  vi.fn(async () => ({
    id: 'out_1',
    providerMessageId: 'prov_1',
    subject: 'Hi',
    to: ['b@example.com'],
    idempotencyKey: 'key-1',
  })),
)

vi.mock('#/server/mail/send', () => ({
  sendMail: sendMailMock,
  getOutboundRequestStatus: async () => ({ status: 'succeeded' }),
}))

vi.mock('#/server/auth/api-key', async (importOriginal) => {
  const mod = await importOriginal<typeof ApiKeyModule>()
  return {
    ...mod,
    authenticateApiKey: async () => {
      const value = currentAuth.value
      if (!value) throw new Error('auth not set in test')
      return value
    },
  }
})

vi.mock('#/server/storage/config', () => ({
  getActiveStorage: async () => ({
    settings: { endpoint: 'https://s3.example.com', bucket: 'b' },
    row: {
      maxAttachmentBytes: 10 * 1024 * 1024,
      keyPrefix: 'attachments/',
    },
  }),
  isAttachmentDownloadEnabled: async () => true,
}))

vi.mock('#/server/storage/s3', () => ({
  presignGet: () => 'https://signed.example/att',
  putObject: async () => undefined,
  uriEncode: (value: string) => value,
}))

const { Route: mailboxesRoute } = await import('#/routes/api/v1/mailboxes')
const { Route: messagesRoute } = await import('#/routes/api/v1/messages')
const { Route: sendRoute } = await import('#/routes/api/v1/send')
const { Route: domainsRoute } = await import('#/routes/api/v1/domains')
const { Route: attachmentRoute } =
  await import('#/routes/api/attachments/$attachmentId')
const { createAgentMailbox } = await import('#/server/mail/mailbox')
const { getSiteSettings } = await import('#/server/settings')

type Handler = (input: never) => Promise<Response>
function handlers(route: unknown): Record<string, Handler> {
  return (
    route as { options: { server: { handlers: Record<string, Handler> } } }
  ).options.server.handlers
}

const mbHandlers = handlers(mailboxesRoute)
const msgHandlers = handlers(messagesRoute)
const sendHandlers = handlers(sendRoute)
const domainHandlers = handlers(domainsRoute)
const attHandlers = handlers(attachmentRoute)

const sessionUser = {
  id: TEST_USER,
  email: 'test@example.com',
  name: 'test',
  image: null,
  role: 'user',
  emailVerified: true,
  mailboxLimit: null,
  sendLimit: null,
  levelId: 'default',
}

function useAgentKey() {
  currentAuth.value = { user: sessionUser, scope: 'agent' }
}

function useFullKey(mailboxId?: string) {
  currentAuth.value = {
    user: sessionUser,
    scope: 'full',
    ...(mailboxId ? { mailboxId } : {}),
  }
}

async function addMailbox(id: string, kind: string) {
  await client.execute({
    sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
          VALUES (?, ?, ?, ?, ?, ?, 'active')`,
    args: [id, TEST_USER, TEST_DOMAIN, id, `${id}@t.local`, kind],
  })
}

async function addMessage(id: string, mailboxId: string) {
  await client.execute({
    sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id, from_address, to_json)
          VALUES (?, ?, ?, 'inbound', 'inbox', 'p_test', 'a@example.com', '[]')`,
    args: [id, TEST_USER, mailboxId],
  })
}

beforeAll(async () => {
  await setupTestDb()
  await getSiteSettings(true)
})

beforeEach(async () => {
  await client.execute('DELETE FROM mailbox_quota')
  await client.execute('DELETE FROM attachment')
  await client.execute('DELETE FROM message_body')
  await client.execute('DELETE FROM message')
  await client.execute('DELETE FROM mailbox')
  await client.execute({
    sql: `UPDATE domain
          SET status = 'verified', receiving_enabled = 1, allow_agent_create = 1
          WHERE id = ?`,
    args: [TEST_DOMAIN],
  })
  await client.execute(
    "UPDATE user_level SET agent_create_per_hour = 10 WHERE id = 'default'",
  )
  sendMailMock.mockClear()
  useAgentKey()
})

describe('Agent 专用 API Key 的路由隔离', () => {
  it('GET /api/v1/mailboxes 只返回 Agent 邮箱，普通 Key 不受影响', async () => {
    await addMailbox('mb_p1', 'permanent')
    await addMailbox('mb_a1', 'agent')

    const res = await mbHandlers.GET({
      request: new Request('http://localhost/api/v1/mailboxes'),
    } as never)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.map((m: { id: string }) => m.id)).toEqual(['mb_a1'])

    useFullKey()
    const fullRes = await mbHandlers.GET({
      request: new Request('http://localhost/api/v1/mailboxes'),
    } as never)
    expect((await fullRes.json()).data).toHaveLength(2)
  })

  it('POST /api/v1/mailboxes 拒绝非 agent kind，允许创建 Agent 邮箱', async () => {
    for (const kind of ['permanent', 'temp']) {
      const res = await mbHandlers.POST({
        request: new Request('http://localhost/api/v1/mailboxes', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ kind, localPart: 'agent-xx99' }),
        }),
      } as never)
      expect(res.status).toBe(403)
    }

    const ok = await mbHandlers.POST({
      request: new Request('http://localhost/api/v1/mailboxes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'agent' }),
      }),
    } as never)
    expect(ok.status).toBe(201)
    const created = await ok.json()
    expect(created.data.kind).toBe('agent')
    expect(created.data.address).toMatch(/^agent-[a-z0-9]{10}@t\.local$/)
  })

  it('DELETE /api/v1/mailboxes 不能删主邮箱，能删 Agent 邮箱', async () => {
    await addMailbox('mb_p1', 'permanent')
    const agent = await createAgentMailbox(TEST_USER)

    const forbidden = await mbHandlers.DELETE({
      request: new Request('http://localhost/api/v1/mailboxes?id=mb_p1', {
        method: 'DELETE',
      }),
    } as never)
    expect(forbidden.status).toBe(403)

    const ok = await mbHandlers.DELETE({
      request: new Request(`http://localhost/api/v1/mailboxes?id=${agent.id}`, {
        method: 'DELETE',
      }),
    } as never)
    expect(ok.status).toBe(200)
  })

  it('GET/PATCH /api/v1/messages 对主邮箱邮件返回 403，对 Agent 邮件可读写', async () => {
    await addMailbox('mb_p1', 'permanent')
    await addMailbox('mb_a1', 'agent')
    await addMessage('msg_p1', 'mb_p1')
    await addMessage('msg_a1', 'mb_a1')

    const detailForbidden = await msgHandlers.GET({
      request: new Request('http://localhost/api/v1/messages?id=msg_p1'),
    } as never)
    expect(detailForbidden.status).toBe(403)

    const listForbidden = await msgHandlers.GET({
      request: new Request('http://localhost/api/v1/messages?mailboxId=mb_p1'),
    } as never)
    expect(listForbidden.status).toBe(403)

    const listAll = await msgHandlers.GET({
      request: new Request('http://localhost/api/v1/messages'),
    } as never)
    expect(
      (await listAll.json()).data.items.map((m: { id: string }) => m.id),
    ).toEqual(['msg_a1'])

    const patchForbidden = await msgHandlers.PATCH({
      request: new Request('http://localhost/api/v1/messages', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'msg_p1', isRead: true }),
      }),
    } as never)
    expect(patchForbidden.status).toBe(403)

    const patchOk = await msgHandlers.PATCH({
      request: new Request('http://localhost/api/v1/messages', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'msg_a1', isRead: true }),
      }),
    } as never)
    expect(patchOk.status).toBe(200)
    const flag = await client.execute(
      "SELECT is_read FROM message WHERE id = 'msg_a1'",
    )
    expect(Number(flag.rows[0]?.is_read)).toBe(1)
  })

  it('POST /api/v1/send 不能从主邮箱发信；GET /api/v1/domains 只列 Agent 域名', async () => {
    await addMailbox('mb_p1', 'permanent')
    const sendRes = await sendHandlers.POST({
      request: new Request('http://localhost/api/v1/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fromMailboxId: 'mb_p1',
          to: 'b@example.com',
          text: 'hi',
        }),
      }),
    } as never)
    expect(sendRes.status).toBe(403)
    expect(sendMailMock).not.toHaveBeenCalled()

    // 从 Agent 邮箱发信：API 路由显式传 channel='api' 并调用 sendMail
    await addMailbox('mb_agent_send', 'agent')
    const agentSend = await sendHandlers.POST({
      request: new Request('http://localhost/api/v1/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fromMailboxId: 'mb_agent_send',
          to: 'b@example.com',
          text: 'hi',
          idempotencyKey: 'agent-key-1',
        }),
      }),
    } as never)
    expect(agentSend.status).toBe(200)
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: TEST_USER }),
      expect.objectContaining({
        channel: 'api',
        fromMailboxId: 'mb_agent_send',
      }),
      expect.objectContaining({
        box: expect.objectContaining({ id: 'mb_agent_send' }),
      }),
    )

    const domainsRes = await domainHandlers.GET({
      request: new Request('http://localhost/api/v1/domains'),
    } as never)
    expect(domainsRes.status).toBe(200)
    const body = await domainsRes.json()
    expect(body.data.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ hostname: 't.local' }),
      ]),
    )

    const tempDomains = await domainHandlers.GET({
      request: new Request('http://localhost/api/v1/domains?kind=temp'),
    } as never)
    expect(tempDomains.status).toBe(403)
  })

  it('附件下载支持 API Key 并按 Agent 作用域隔离', async () => {
    await addMailbox('mb_p1', 'permanent')
    await addMailbox('mb_a1', 'agent')
    await addMessage('msg_p1', 'mb_p1')
    await addMessage('msg_a1', 'mb_a1')
    for (const [attId, msgId] of [
      ['att_p1', 'msg_p1'],
      ['att_a1', 'msg_a1'],
    ]) {
      await client.execute({
        sql: `INSERT INTO attachment (id, message_id, filename, storage_key)
              VALUES (?, ?, 'a.txt', ?)`,
        args: [attId, msgId, `attachments/${msgId}/${attId}`],
      })
    }

    const ok = await attHandlers.GET({
      params: { attachmentId: 'att_a1' },
      request: new Request('http://localhost/api/attachments/att_a1', {
        headers: { 'x-api-key': 'test-key' },
      }),
    } as never)
    expect(ok.status).toBe(302)
    expect(ok.headers.get('location')).toBe('https://signed.example/att')

    const denied = await attHandlers.GET({
      params: { attachmentId: 'att_p1' },
      request: new Request('http://localhost/api/attachments/att_p1', {
        headers: { authorization: 'Bearer test-key' },
      }),
    } as never)
    expect(denied.status).toBe(404)

    // 普通全权限 Key 可以下载主邮箱附件；绑定其他邮箱的 Key 不可以
    useFullKey()
    const fullOk = await attHandlers.GET({
      params: { attachmentId: 'att_p1' },
      request: new Request('http://localhost/api/attachments/att_p1', {
        headers: { 'x-api-key': 'full-key' },
      }),
    } as never)
    expect(fullOk.status).toBe(302)

    useFullKey('mb_other')
    const boundDenied = await attHandlers.GET({
      params: { attachmentId: 'att_p1' },
      request: new Request('http://localhost/api/attachments/att_p1', {
        headers: { 'x-api-key': 'bound-key' },
      }),
    } as never)
    expect(boundDenied.status).toBe(404)
  })

  it('GET /api/v1/messages 对 Agent Key 默认扁平返回（不折叠会话），可显式 view=thread', async () => {
    await addMailbox('mb_flat_a', 'agent')
    await client.execute({
      sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id, from_address, to_json, thread_key, received_at, created_at)
            VALUES ('mf1', ?, 'mb_flat_a', 'inbound', 'inbox', 'p_test', 'a@example.com', '[]', 'th_same', 1700000001000, 1700000001000),
                   ('mf2', ?, 'mb_flat_a', 'inbound', 'inbox', 'p_test', 'a@example.com', '[]', 'th_same', 1700000002000, 1700000002000)`,
      args: [TEST_USER, TEST_USER],
    })

    const defaultRes = await msgHandlers.GET({
      request: new Request(
        'http://localhost/api/v1/messages?mailboxId=mb_flat_a',
      ),
    } as never)
    expect(defaultRes.status).toBe(200)
    const defaultBody = await defaultRes.json()
    expect(defaultBody.data.items.map((m: { id: string }) => m.id)).toEqual([
      'mf2',
      'mf1',
    ])
    expect(
      defaultBody.data.items.every(
        (m: { threadCount: number }) => m.threadCount === 1,
      ),
    ).toBe(true)

    const threadRes = await msgHandlers.GET({
      request: new Request(
        'http://localhost/api/v1/messages?mailboxId=mb_flat_a&view=thread',
      ),
    } as never)
    const threadBody = await threadRes.json()
    expect(threadBody.data.items).toHaveLength(1)
    expect(threadBody.data.items[0].id).toBe('mf2')

    // 扁平模式 keyset 游标分页：limit=1 翻页不重不漏
    const p1 = await (
      await msgHandlers.GET({
        request: new Request(
          'http://localhost/api/v1/messages?mailboxId=mb_flat_a&limit=1',
        ),
      } as never)
    ).json()
    expect(p1.data.items.map((m: { id: string }) => m.id)).toEqual(['mf2'])
    const p2 = await (
      await msgHandlers.GET({
        request: new Request(
          `http://localhost/api/v1/messages?mailboxId=mb_flat_a&limit=1&cursor=${encodeURIComponent(p1.data.nextCursor)}`,
        ),
      } as never)
    ).json()
    expect(p2.data.items.map((m: { id: string }) => m.id)).toEqual(['mf1'])
    expect(p2.data.nextCursor).toBeNull()
  })

  it('GET /api/v1/mailboxes 支持 cursor keyset 并返回顶层 nextCursor（data 仍为数组）', async () => {
    await addMailbox('mb_k1', 'agent')
    await addMailbox('mb_k2', 'agent')
    await addMailbox('mb_k3', 'agent')
    // 同一秒 created_at，验证 id 尾键游标不丢同秒行
    await client.execute({
      sql: "UPDATE mailbox SET created_at = 1700000000 WHERE id IN ('mb_k1','mb_k2','mb_k3')",
    })

    const r1 = await (
      await mbHandlers.GET({
        request: new Request('http://localhost/api/v1/mailboxes?limit=2'),
      } as never)
    ).json()
    expect(Array.isArray(r1.data)).toBe(true)
    expect(r1.data).toHaveLength(2)
    expect(r1.nextCursor).toBeTruthy()

    const r2 = await (
      await mbHandlers.GET({
        request: new Request(
          `http://localhost/api/v1/mailboxes?limit=2&cursor=${encodeURIComponent(r1.nextCursor)}`,
        ),
      } as never)
    ).json()
    expect(r2.data).toHaveLength(1)
    expect(r2.nextCursor).toBeNull()

    const ids = [...r1.data, ...r2.data].map((m: { id: string }) => m.id)
    expect(new Set(ids).size).toBe(3)
  })
})
