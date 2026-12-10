import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { listSelectableDomains } from '#/server/mail/mailbox'

import { TEST_PROVIDER, client, setupTestDb } from '../setup/db'

/**
 * 管理端拖拽排序（domain.sort_order）必须影响所有面向用户的域名列表。
 * 这里锁住 listSelectableDomains 的排序：默认域标记优先，其次 sort_order，
 * 最后才回退到创建时间。
 */
beforeAll(() => setupTestDb())

beforeEach(async () => {
  await client.execute('DELETE FROM domain')
})

async function addDomain(
  id: string,
  hostname: string,
  sortOrder: number,
  patch: Record<string, unknown> = {},
) {
  const row: Record<string, unknown> = {
    id,
    hostname,
    provider_config_id: TEST_PROVIDER,
    status: 'verified',
    receiving_enabled: 1,
    allow_permanent_create: 1,
    allow_temp_create: 1,
    sort_order: sortOrder,
    ...patch,
  }
  const cols = Object.keys(row)
  await client.execute({
    sql: `INSERT INTO domain (${cols.map((c) => `"${c}"`).join(', ')})
          VALUES (${cols.map(() => '?').join(', ')})`,
    args: cols.map((c) => row[c] as string | number),
  })
}

describe('域名显示顺序', () => {
  it('长期邮箱域名按 sort_order 升序返回', async () => {
    await addDomain('d_c', 'c.test', 2)
    await addDomain('d_a', 'a.test', 0)
    await addDomain('d_b', 'b.test', 1)

    const rows = await listSelectableDomains('permanent')
    expect(rows.map((row) => row.hostname)).toEqual([
      'a.test',
      'b.test',
      'c.test',
    ])
  })

  it('默认域标记仍然优先于拖拽顺序', async () => {
    await addDomain('d_a', 'a.test', 0)
    await addDomain('d_b', 'b.test', 1)
    await addDomain('d_default', 'default.test', 9, { is_default_temp: 1 })

    const rows = await listSelectableDomains('temp')
    expect(rows[0]?.hostname).toBe('default.test')
    expect(rows.slice(1).map((row) => row.hostname)).toEqual([
      'a.test',
      'b.test',
    ])
  })

  it('排序位相同的域名按创建时间倒序兜底（历史数据）', async () => {
    await client.execute({
      sql: `INSERT INTO domain (id, hostname, provider_config_id, status,
              receiving_enabled, allow_permanent_create, allow_temp_create, sort_order, created_at)
            VALUES ('d_old', 'old.test', ?, 'verified', 1, 1, 1, 0, 1000),
                   ('d_new', 'new.test', ?, 'verified', 1, 1, 1, 0, 2000)`,
      args: [TEST_PROVIDER, TEST_PROVIDER],
    })

    const rows = await listSelectableDomains('permanent')
    expect(rows.map((row) => row.hostname)).toEqual(['new.test', 'old.test'])
  })
})
