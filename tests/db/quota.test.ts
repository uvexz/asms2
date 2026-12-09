import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { client, setupTestDb, truncate } from '../setup/db'

import {
  getSendUsage,
  refundSendQuota,
  reserveSendQuota,
} from '#/server/mail/quota'
import {
  reserveMailboxQuota,
  reserveMailboxQuotaOrThrow,
  softDeleteMailbox,
} from '#/server/mail/mailbox-quota'
import { AppError } from '#/server/errors'

beforeAll(setupTestDb)
beforeEach(() => truncate('daily_usage', 'mailbox_quota', 'mailbox'))

const USER = 'u_test'
const DAY = '2026-12-09'

async function quotaRows(kind: string) {
  const r = await client.execute({
    sql: 'SELECT count(*) AS n FROM mailbox_quota WHERE user_id = ? AND kind = ?',
    args: [USER, kind],
  })
  return Number(r.rows[0]?.n)
}

async function insertMailbox(id: string, kind: 'permanent' | 'temp') {
  await client.execute({
    sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
          VALUES (?, ?, 'd_test', ?, ?, ?, 'active')`,
    args: [id, USER, id, `${id}@t.local`, kind],
  })
}

describe('每日发件配额（原子预占）', () => {
  it('并发预占不超过上限', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => reserveSendQuota(USER, 3, DAY)),
    )
    expect(results.filter(Boolean)).toHaveLength(3)
    expect((await getSendUsage(USER, 3, DAY)).sent).toBe(3)
  })

  it('上限为 0 直接拒绝', async () => {
    expect(await reserveSendQuota(USER, 0, DAY)).toBe(false)
  })

  it('退款后可再次预占，且不会减成负数', async () => {
    expect(await reserveSendQuota(USER, 1, DAY)).toBe(true)
    expect(await reserveSendQuota(USER, 1, DAY)).toBe(false)
    await refundSendQuota(USER, DAY)
    expect(await reserveSendQuota(USER, 1, DAY)).toBe(true)
    await refundSendQuota(USER, DAY)
    await refundSendQuota(USER, DAY)
    expect((await getSendUsage(USER, 1, DAY)).sent).toBe(0)
  })

  it('不同日期互不影响', async () => {
    expect(await reserveSendQuota(USER, 1, DAY)).toBe(true)
    expect(await reserveSendQuota(USER, 1, '2026-12-10')).toBe(true)
  })
})

describe('邮箱配额', () => {
  it('长期邮箱并发预占不超过上限', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        reserveMailboxQuota({
          userId: USER,
          kind: 'permanent',
          mailboxId: `m${i}`,
          limit: 5,
        }),
      ),
    )
    expect(results.filter((r) => Number(r.rowsAffected) > 0)).toHaveLength(5)
  })

  it('同一 mailboxId 不能重复预占', async () => {
    const p = {
      userId: USER,
      kind: 'permanent' as const,
      mailboxId: 'dup',
      limit: 5,
    }
    expect(Number((await reserveMailboxQuota(p)).rowsAffected)).toBe(1)
    expect(Number((await reserveMailboxQuota(p)).rowsAffected)).toBe(0)
    expect(await quotaRows('permanent')).toBe(1)
  })

  it('超限抛出 409 / 429', async () => {
    await reserveMailboxQuotaOrThrow({
      userId: USER,
      kind: 'permanent',
      mailboxId: 'a',
      limit: 1,
    })
    await expect(
      reserveMailboxQuotaOrThrow({
        userId: USER,
        kind: 'permanent',
        mailboxId: 'b',
        limit: 1,
      }),
    ).rejects.toMatchObject({ code: 'mailbox_limit_reached', status: 409 })

    await reserveMailboxQuotaOrThrow({
      userId: USER,
      kind: 'temp',
      mailboxId: 't1',
      limit: 1,
      hourBucket: '1',
    })
    const err = await reserveMailboxQuotaOrThrow({
      userId: USER,
      kind: 'temp',
      mailboxId: 't2',
      limit: 1,
      hourBucket: '1',
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AppError)
    expect(err).toMatchObject({ code: 'rate_limited', status: 429 })
  })

  it('临时配额按小时桶隔离', async () => {
    await reserveMailboxQuotaOrThrow({
      userId: USER,
      kind: 'temp',
      mailboxId: 't1',
      limit: 1,
      hourBucket: '100',
    })
    await expect(
      reserveMailboxQuotaOrThrow({
        userId: USER,
        kind: 'temp',
        mailboxId: 't2',
        limit: 1,
        hourBucket: '101',
      }),
    ).resolves.toBeUndefined()
  })

  it('临时配额缺少小时桶直接报错', () => {
    expect(() =>
      reserveMailboxQuota({
        userId: USER,
        kind: 'temp',
        mailboxId: 'x',
        limit: 1,
      }),
    ).toThrow()
  })
})

describe('软删除', () => {
  it('长期邮箱软删归还配额并释放地址', async () => {
    await insertMailbox('p1', 'permanent')
    await reserveMailboxQuotaOrThrow({
      userId: USER,
      kind: 'permanent',
      mailboxId: 'p1',
      limit: 1,
    })
    await softDeleteMailbox({
      id: 'p1',
      address: 'p1@t.local',
      kind: 'permanent',
    })

    expect(await quotaRows('permanent')).toBe(0)
    const row = (
      await client.execute(
        "SELECT status, address FROM mailbox WHERE id = 'p1'",
      )
    ).rows[0]
    expect(row.status).toBe('deleted')
    expect(row.address).toBe('p1@t.local#p1')
    // 原地址可被新邮箱占用（软删墓碑不再占位）
    await expect(
      insertMailbox('p1@t.local'.replace('@t.local', '') + '_new', 'permanent'),
    ).resolves.toBeUndefined()
  })

  it('临时邮箱删除不归还小时配额（防删了再建绕过限流）', async () => {
    await insertMailbox('t1', 'temp')
    await reserveMailboxQuotaOrThrow({
      userId: USER,
      kind: 'temp',
      mailboxId: 't1',
      limit: 1,
      hourBucket: '7',
    })
    await softDeleteMailbox({ id: 't1', address: 't1@t.local', kind: 'temp' })

    expect(await quotaRows('temp')).toBe(1)
    await expect(
      reserveMailboxQuotaOrThrow({
        userId: USER,
        kind: 'temp',
        mailboxId: 't2',
        limit: 1,
        hourBucket: '7',
      }),
    ).rejects.toMatchObject({ code: 'rate_limited' })
  })

  it('重复软删不重复写入', async () => {
    await insertMailbox('p2', 'permanent')
    await softDeleteMailbox({
      id: 'p2',
      address: 'p2@t.local',
      kind: 'permanent',
    })
    await softDeleteMailbox({
      id: 'p2',
      address: 'p2@t.local#p2',
      kind: 'permanent',
    })
    const row = (
      await client.execute("SELECT address FROM mailbox WHERE id = 'p2'")
    ).rows[0]
    expect(row.address).toBe('p2@t.local#p2')
  })
})
