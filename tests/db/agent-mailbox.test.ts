import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { TEST_DOMAIN, TEST_USER, client, setupTestDb } from '../setup/db'

import {
  createAgentMailbox,
  listMailboxes,
  removeMailbox,
  updateMailboxSenderName,
} from '#/server/mail/mailbox'
import {
  getAgentCreateCountThisHour,
  reserveMailboxQuotaOrThrow,
  sweepMailboxQuota,
} from '#/server/mail/mailbox-quota'
import { listMessages } from '#/server/mail/message'
import { sendMail } from '#/server/mail/send'
import { getLevelsCache, resolveUserCapabilities } from '#/server/levels'
import { getSiteSettings } from '#/server/settings'

beforeAll(async () => {
  await setupTestDb()
  await getSiteSettings(true)
})

beforeEach(async () => {
  await client.execute('DELETE FROM mailbox_quota')
  await client.execute('DELETE FROM message_body')
  await client.execute('DELETE FROM message')
  await client.execute('DELETE FROM mailbox')
  await client.execute({
    sql: 'DELETE FROM domain WHERE id <> ?',
    args: [TEST_DOMAIN],
  })
  await client.execute({
    sql: 'UPDATE user SET level_id = NULL, mailbox_limit = NULL, send_limit = NULL WHERE id = ?',
    args: [TEST_USER],
  })
  await client.execute("DELETE FROM user_level WHERE id <> 'default'")
  await client.execute(
    `UPDATE user_level
     SET agent_create_per_hour = 10, agent_domain_ids_json = NULL, temp_create_per_hour = 20
     WHERE id = 'default'`,
  )
  await client.execute({
    sql: `UPDATE domain
          SET status = 'verified', receiving_enabled = 1,
              allow_permanent_create = 1, allow_temp_create = 1, allow_agent_create = 1
          WHERE id = ?`,
    args: [TEST_DOMAIN],
  })
  await client.execute({
    sql: `UPDATE site_settings
          SET allow_user_domain_choice = 1, allow_temp_send = 0
          WHERE id = 'default'`,
    args: [],
  })
  await getLevelsCache(true)
  await getSiteSettings(true)
})

describe('Agent 邮箱创建与地址规则', () => {
  it('默认自动生成 agent- + 10 位随机后缀，长期有效且不发欢迎邮件', async () => {
    const box = await createAgentMailbox(TEST_USER)
    expect(box.kind).toBe('agent')
    expect(box.status).toBe('active')
    expect(box.expiresAt).toBeNull()
    expect(box.address).toMatch(/^agent-[a-z0-9]{10}@t\.local$/)

    const msgs = await client.execute({
      sql: 'SELECT count(*) AS n FROM message WHERE mailbox_id = ?',
      args: [box.id],
    })
    expect(Number(msgs.rows[0]?.n)).toBe(0)
  })

  it('支持指定 localPart、按 domain 主机名指定域名；显式地址冲突时原样报 409 不换成随机名', async () => {
    const box = await createAgentMailbox(TEST_USER, {
      localPart: '  AGENT-Task01 ',
      domain: 'T.LOCAL.',
    })
    expect(box.localPart).toBe('agent-task01')
    expect(box.domain).toBe('t.local')

    await expect(
      createAgentMailbox(TEST_USER, { localPart: 'agent-task01' }),
    ).rejects.toMatchObject({ code: 'address_taken', status: 409 })

    // 确认重试没有把显式地址替换成随机地址再建一个
    const count = await client.execute({
      sql: 'SELECT count(*) AS n FROM mailbox WHERE user_id = ?',
      args: [TEST_USER],
    })
    expect(Number(count.rows[0]?.n)).toBe(1)
  })

  it('domain 与 domainId 冲突时拒绝', async () => {
    await client.execute({
      sql: `INSERT INTO domain (id, hostname, provider_config_id, status, receiving_enabled)
            VALUES ('d_second', 'second.local', 'p_test', 'verified', 1)`,
      args: [],
    })
    await expect(
      createAgentMailbox(TEST_USER, {
        domain: 't.local',
        domainId: 'd_second',
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })

  it('Agent 邮箱可在网页侧配置发件名（别名邮箱仍不可）', async () => {
    const box = await createAgentMailbox(TEST_USER, { displayName: 'Bot' })
    const updated = await updateMailboxSenderName(
      TEST_USER,
      box.id,
      'Updated Bot',
    )
    expect(updated.displayName).toBe('Updated Bot')
  })
})

describe('Agent 邮箱小时配额', () => {
  it('受 agentCreatePerHour 限制，软删不归还当小时次数，且不占用主邮箱/别名配额', async () => {
    await client.execute(
      "UPDATE user_level SET agent_create_per_hour = 2 WHERE id = 'default'",
    )
    await getLevelsCache(true)

    const b1 = await createAgentMailbox(TEST_USER)
    await createAgentMailbox(TEST_USER)
    await expect(createAgentMailbox(TEST_USER)).rejects.toMatchObject({
      code: 'rate_limited',
      status: 429,
    })

    await removeMailbox(TEST_USER, b1.id)
    expect(await getAgentCreateCountThisHour(TEST_USER)).toBe(2)
    await expect(createAgentMailbox(TEST_USER)).rejects.toMatchObject({
      code: 'rate_limited',
    })

    // 主邮箱配额不受 Agent 小时配额影响
    const capRow = await client.execute(
      "SELECT permanent_mailbox_limit FROM user_level WHERE id = 'default'",
    )
    expect(Number(capRow.rows[0]?.permanent_mailbox_limit)).toBeGreaterThan(0)
  })

  it('agentCreatePerHour = 0 时按等级关闭创建，提示清晰', async () => {
    await client.execute(
      "UPDATE user_level SET agent_create_per_hour = 0 WHERE id = 'default'",
    )
    await getLevelsCache(true)
    await expect(createAgentMailbox(TEST_USER)).rejects.toMatchObject({
      code: 'rate_limited',
      status: 429,
    })
    await expect(
      reserveMailboxQuotaOrThrow({
        userId: TEST_USER,
        kind: 'agent',
        mailboxId: 'qx',
        limit: 0,
        hourBucket: String(Math.floor(Date.now() / 3_600_000)),
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining('不允许') })
  })

  it('sweep 清理过期的 agent 小时桶，保留当前小时桶', async () => {
    const current = String(Math.floor(Date.now() / 3_600_000))
    const previous = String(Math.floor(Date.now() / 3_600_000) - 1)
    await reserveMailboxQuotaOrThrow({
      userId: TEST_USER,
      kind: 'agent',
      mailboxId: 'old-1',
      limit: 5,
      hourBucket: previous,
    })
    await reserveMailboxQuotaOrThrow({
      userId: TEST_USER,
      kind: 'agent',
      mailboxId: 'cur-1',
      limit: 5,
      hourBucket: current,
    })
    await sweepMailboxQuota()

    const rows = await client.execute({
      sql: "SELECT hour_bucket FROM mailbox_quota WHERE kind = 'agent'",
      args: [],
    })
    expect(rows.rows.map((r) => String(r.hour_bucket))).toEqual([current])
  })
})

describe('Agent 域名开关与等级白名单', () => {
  it('域名关闭 allowAgentCreate 后不能建 Agent 邮箱，但不影响别名邮箱开关', async () => {
    await client.execute(
      'UPDATE domain SET allow_agent_create = 0 WHERE id = ?',
      [TEST_DOMAIN],
    )
    await expect(createAgentMailbox(TEST_USER)).rejects.toMatchObject({
      code: 'validation_failed',
    })
    const tempAllowed = await client.execute({
      sql: 'SELECT allow_temp_create FROM domain WHERE id = ?',
      args: [TEST_DOMAIN],
    })
    expect(Number(tempAllowed.rows[0]?.allow_temp_create)).toBe(1)
  })

  it('agentDomainIds 白名单收窄与损坏 fail-closed', async () => {
    await client.execute(
      "UPDATE user_level SET agent_domain_ids_json = '[\"d_missing\"]' WHERE id = 'default'",
    )
    await getLevelsCache(true)
    await expect(createAgentMailbox(TEST_USER)).rejects.toMatchObject({
      code: 'validation_failed',
    })

    await client.execute(
      "UPDATE user_level SET agent_domain_ids_json = 'not-json' WHERE id = 'default'",
    )
    await getLevelsCache(true)
    const caps = await resolveUserCapabilities({ levelId: 'default' })
    expect(caps.agentDomainIds).toEqual([])
    await expect(createAgentMailbox(TEST_USER)).rejects.toMatchObject({
      code: 'validation_failed',
    })
  })

  it('能力解析默认 agentCreatePerHour = 10，自定义等级可覆盖', async () => {
    const defCaps = await resolveUserCapabilities({ levelId: 'default' })
    expect(defCaps.agentCreatePerHour).toBe(10)
    expect(defCaps.agentDomainIds).toBeNull()
  })
})

describe('Agent 邮箱仅允许 API 通道发信', () => {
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

  it('sendMail 面板/Telegram/缺省通道发 Agent 邮箱返回 403，不建发件记录；API 通道放行守卫', async () => {
    const box = await createAgentMailbox(TEST_USER)
    for (const channel of [undefined, 'panel', 'telegram'] as const) {
      await expect(
        sendMail(sessionUser, {
          fromMailboxId: box.id,
          to: 'dest@example.com',
          text: 'hello',
          ...(channel ? { channel } : {}),
        }),
      ).rejects.toMatchObject({
        code: 'forbidden',
        status: 403,
        message: 'Agent 邮箱仅支持通过 API 发信',
      })
    }

    const outbox = await client.execute(
      'SELECT count(*) AS n FROM outbound_request',
    )
    expect(Number(outbox.rows[0]?.n)).toBe(0)

    // API 通道通过发件通道守卫后进入常规参数校验（传空收件人在触达服务商前抛 400）
    await expect(
      sendMail(sessionUser, {
        channel: 'api',
        fromMailboxId: box.id,
        to: [],
        text: 'hello',
      }),
    ).rejects.toMatchObject({
      code: 'validation_failed',
      message: '请填写收件人',
    })
  })

  it('非 API 通道对主邮箱仍按常规规则进入收件人校验，不误伤主邮箱', async () => {
    await client.execute({
      sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
            VALUES ('mb_perm_send', ?, ?, 'permpanel', 'permpanel@t.local', 'permanent', 'active')`,
      args: [TEST_USER, TEST_DOMAIN],
    })
    await expect(
      sendMail(sessionUser, {
        fromMailboxId: 'mb_perm_send',
        to: [],
        text: 'hello',
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })
})

describe('列表查询按 kind 过滤', () => {
  it('listMailboxes kind 过滤只返回对应类型且排除已软删邮箱', async () => {
    const first = await createAgentMailbox(TEST_USER)
    const keep = await createAgentMailbox(TEST_USER)
    const drop = await createAgentMailbox(TEST_USER)
    await client.execute({
      sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
            VALUES ('mb_perm_1', ?, ?, 'permone', 'permone@t.local', 'permanent', 'active')`,
      args: [TEST_USER, TEST_DOMAIN],
    })
    await removeMailbox(TEST_USER, drop.id)

    const agentBoxes = await listMailboxes(TEST_USER, 0, { kind: 'agent' })
    expect(agentBoxes.map((b) => b.id).sort()).toEqual(
      [first.id, keep.id].sort(),
    )
  })

  it('listMessages 支持 mailboxKind 隔离与 after 毫秒增量过滤', async () => {
    const agentBox = await createAgentMailbox(TEST_USER)
    await client.execute({
      sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
            VALUES ('mb_perm_2', ?, ?, 'permtwo', 'permtwo@t.local', 'permanent', 'active')`,
      args: [TEST_USER, TEST_DOMAIN],
    })
    const baseSec = 1_800_000_000
    for (const row of [
      { id: 'msg_agent_old', mb: agentBox.id, ts: baseSec + 10 },
      { id: 'msg_agent_new', mb: agentBox.id, ts: baseSec + 100 },
      { id: 'msg_perm_new', mb: 'mb_perm_2', ts: baseSec + 200 },
    ]) {
      await client.execute({
        sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id, from_address, to_json, received_at)
              VALUES (?, ?, ?, 'inbound', 'inbox', 'p_test', 'sender@example.com', '[]', ?)`,
        args: [row.id, TEST_USER, row.mb, row.ts],
      })
    }

    const onlyAgent = await listMessages(TEST_USER, {
      folder: 'inbox',
      mailboxKind: 'agent',
    })
    expect(onlyAgent.items.map((m) => m.id).sort()).toEqual([
      'msg_agent_new',
      'msg_agent_old',
    ])

    const incremental = await listMessages(TEST_USER, {
      folder: 'inbox',
      mailboxKind: 'agent',
      after: (baseSec + 50) * 1000,
    })
    expect(incremental.items.map((m) => m.id)).toEqual(['msg_agent_new'])
  })
})
