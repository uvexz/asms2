/**
 * sweep 清理完整性的回归测试（审计 P0-3 / P1-1）。
 *
 * `purgeMessages` 必须显式删 `attachment` / `message_body` / `message_fts` /
 * `telegram_push` / `message` 五张表（不依赖 ON DELETE CASCADE），并且在删行之前
 * 把 `attachment.storage_key` 对应的对象从 S3 里删掉 —— 行没了就再也找不到该删哪个对象。
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  TEST_DOMAIN,
  TEST_PROVIDER,
  TEST_USER,
  client,
  setupTestDb,
  truncate,
} from '../setup/db'

const storage = vi.hoisted(() => ({
  row: null as null | Record<string, unknown>,
  settings: null as null | Record<string, unknown>,
  deleted: [] as string[],
  /** 让某个 key 的删除抛错，验证 best-effort 语义 */
  failKeys: new Set<string>(),
}))

vi.mock('#/server/storage/config', () => ({
  getStorageRow: async () => storage.row,
  toS3Settings: () => storage.settings,
  invalidateStorageCache: () => undefined,
  getActiveStorage: async () => null,
  isAttachmentDownloadEnabled: async () => false,
}))

vi.mock('#/server/storage/s3', () => ({
  deleteObject: async (_settings: unknown, key: string) => {
    if (storage.failKeys.has(key))
      throw new Error(`S3 DELETE ${key} 返回 HTTP 500`)
    storage.deleted.push(key)
  },
  putObject: async () => undefined,
  presignGet: () => '',
  probeStorage: async () => ({ latencyMs: 0 }),
  uriEncode: (value: string) => value,
}))

const { sweep, acquireSweepLease, releaseSweepLease } =
  await import('#/server/jobs/sweep')
const { getSiteSettings } = await import('#/server/settings')
const { createMailbox } = await import('#/server/mail/mailbox')

const MAILBOX = 'mb_sweep'
/** 远早于任何 trashRetentionDays 默认值 */
const LONG_AGO = 1_600_000_000

beforeAll(async () => {
  await setupTestDb()
  await client.execute({
    sql: `INSERT OR IGNORE INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
          VALUES (?, ?, ?, 'sweep', 'sweep@t.local', 'permanent', 'active')`,
    args: [MAILBOX, TEST_USER, TEST_DOMAIN],
  })
})

beforeEach(async () => {
  await truncate(
    'telegram_push',
    'attachment',
    'message_body',
    'message_fts',
    'message',
  )
  storage.row = { id: 'default', enabled: true }
  storage.settings = { endpoint: 'https://s3.example.com', bucket: 'b' }
  storage.deleted = []
  storage.failKeys = new Set()
})

async function addTrashedMessage(id: string, keys: string[]) {
  await client.execute({
    sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id,
          provider_message_id, from_address, to_json, subject, is_read, received_at, trashed_at)
          VALUES (?, ?, ?, 'inbound', 'trash', ?, ?, 'a@example.com', '[]', 's', 0, ?, ?)`,
    args: [id, TEST_USER, MAILBOX, TEST_PROVIDER, id, LONG_AGO, LONG_AGO],
  })
  await client.execute({
    sql: `INSERT INTO message_body (message_id, html_sanitized, text_body) VALUES (?, '<p>x</p>', 'x')`,
    args: [id],
  })
  await client.execute({
    sql: `INSERT INTO message_fts (message_id, user_id, subject, sender, body)
          VALUES (?, ?, 's', 'a@example.com', 'x')`,
    args: [id, TEST_USER],
  })
  for (const [index, key] of keys.entries()) {
    await client.execute({
      sql: `INSERT INTO attachment (id, message_id, provider_attachment_id, filename, content_type, size, storage_key)
            VALUES (?, ?, ?, ?, 'image/png', 68, ?)`,
      args: [`${id}_att${index}`, id, `pa${index}`, `${index}.png`, key],
    })
  }
  await client.execute({
    sql: `INSERT INTO telegram_push (chat_id, tg_message_id, message_id, user_id) VALUES (?, ?, ?, ?)`,
    args: [`chat_${id}`, 1, id, TEST_USER],
  })
}

async function count(table: string, where = '1=1') {
  const result = await client.execute(
    `SELECT count(*) AS c FROM "${table}" WHERE ${where}`,
  )
  return Number(result.rows[0]?.c ?? 0)
}

describe('sweep 清理完整性', () => {
  it('回收站过期：五张表一起清空，并删除 S3 附件对象', async () => {
    await addTrashedMessage('m1', [
      'attachments/m1/a.png',
      'attachments/m1/b.png',
    ])

    const stats = await sweep()

    expect(stats.purgedTrash).toBe(1)
    expect(await count('message')).toBe(0)
    expect(await count('message_body')).toBe(0)
    expect(await count('attachment')).toBe(0)
    expect(await count('message_fts')).toBe(0)
    expect(await count('telegram_push')).toBe(0)
    expect(storage.deleted.sort()).toEqual([
      'attachments/m1/a.png',
      'attachments/m1/b.png',
    ])
    expect(stats.purgedStorageObjects).toBe(2)
    expect(stats.failedStorageObjects).toBe(0)
  })

  it('没有转存过的附件不触发任何对象删除', async () => {
    await addTrashedMessage('m2', [])

    await sweep()

    expect(await count('message')).toBe(0)
    expect(storage.deleted).toEqual([])
  })

  it('对象删除失败只记日志，不阻塞邮件行清理（best-effort）', async () => {
    await addTrashedMessage('m3', [
      'attachments/m3/a.png',
      'attachments/m3/b.png',
    ])
    storage.failKeys.add('attachments/m3/a.png')

    const stats = await sweep()

    expect(await count('message')).toBe(0)
    expect(await count('attachment')).toBe(0)
    expect(storage.deleted).toEqual(['attachments/m3/b.png'])
    expect(stats.purgedStorageObjects).toBe(1)
    expect(stats.failedStorageObjects).toBe(1)
  })

  it('对象存储未配置时仍清理邮件行，并把失败数计入统计', async () => {
    await addTrashedMessage('m4', ['attachments/m4/a.png'])
    storage.settings = null

    const stats = await sweep()

    expect(await count('message')).toBe(0)
    expect(await count('attachment')).toBe(0)
    expect(stats.failedStorageObjects).toBe(1)
  })

  it('未过期的回收站邮件不动', async () => {
    await client.execute({
      sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id,
            provider_message_id, from_address, to_json, subject, is_read, received_at, trashed_at)
            VALUES ('m5', ?, ?, 'inbound', 'trash', ?, 'm5', 'a@example.com', '[]', 's', 0, ?, ?)`,
      args: [
        TEST_USER,
        MAILBOX,
        TEST_PROVIDER,
        LONG_AGO,
        Math.floor(Date.now() / 1000),
      ],
    })
    await client.execute({
      sql: `INSERT INTO attachment (id, message_id, provider_attachment_id, filename, content_type, size, storage_key)
            VALUES ('m5_att', 'm5', 'pa', 'a.png', 'image/png', 68, 'attachments/m5/a.png')`,
      args: [],
    })

    await sweep()

    expect(await count('message')).toBe(1)
    expect(await count('attachment')).toBe(1)
    expect(storage.deleted).toEqual([])
  })

  it('停用的别名邮箱到期后同样进入清理，释放地址', async () => {
    await client.execute({
      sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status, expires_at)
            VALUES ('mb_disabled_temp', ?, ?, 'disabledtemp', 'disabledtemp@t.local', 'temp', 'disabled', ?)`,
      args: [TEST_USER, TEST_DOMAIN, LONG_AGO],
    })

    await sweep()

    const row = (
      await client.execute(
        "SELECT status, address FROM mailbox WHERE id = 'mb_disabled_temp'",
      )
    ).rows[0]
    expect(row.status).toBe('deleted')
    expect(String(row.address)).toContain('#mb_disabled_temp')
  })

  it('sweep 租约：同一时刻只允许一个实例运行，释放后可重新获取', async () => {
    const first = await acquireSweepLease()
    expect(first).not.toBeNull()
    expect(await acquireSweepLease()).toBeNull()
    await releaseSweepLease(first!)
    const second = await acquireSweepLease()
    expect(second).not.toBeNull()
    // 旧 owner 不能释放新租约
    await releaseSweepLease(first!)
    expect(await acquireSweepLease()).toBeNull()
    await releaseSweepLease(second!)
  })

  it('sweep 成功后写入运行时间，供 /api/health 读取', async () => {
    await sweep()
    const row = (
      await client.execute(
        "SELECT value FROM app_meta WHERE key = 'sweep:last_success_at'",
      )
    ).rows[0]
    expect(Number(row.value)).toBeGreaterThan(0)
  })
})

describe('过期别名冷却期从墓碑化起算', () => {
  it('grace 时长不小于冷却时长时，墓碑化后地址仍在冷却期内', async () => {
    const before = await getSiteSettings(true)
    await client.execute({
      sql: 'UPDATE site_settings SET temp_grace_minutes = 1440, temp_cooldown_hours = 24 WHERE id = ?',
      args: [before.id],
    })
    await getSiteSettings(true)
    await client.execute(
      `UPDATE domain SET status = 'verified', receiving_enabled = 1, allow_temp_create = 1 WHERE id = '${TEST_DOMAIN}'`,
    )

    try {
      const expiredAt = Math.floor(Date.now() / 1000) - 25 * 3600
      await client.execute({
        sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status, expires_at)
              VALUES ('mb_cooldown_check', ?, ?, 'oldtemplocal', 'oldtemplocal@t.local', 'temp', 'active', ?)`,
        args: [TEST_USER, TEST_DOMAIN, expiredAt],
      })

      await sweep()

      const row = (
        await client.execute(
          "SELECT status, deleted_at FROM mailbox WHERE id = 'mb_cooldown_check'",
        )
      ).rows[0]
      expect(row.status).toBe('deleted')
      // deleted_at 应为本次实际删除时间，而不是回推 24 小时的 graceCutoff
      expect(Number(row.deleted_at)).toBeGreaterThanOrEqual(
        Math.floor(Date.now() / 1000) - 60,
      )

      await expect(
        createMailbox(TEST_USER, {
          kind: 'temp',
          localPart: 'oldtemplocal',
        }),
      ).rejects.toMatchObject({ code: 'address_taken', status: 409 })
    } finally {
      await client.execute({
        sql: 'UPDATE site_settings SET temp_grace_minutes = ?, temp_cooldown_hours = ? WHERE id = ?',
        args: [before.tempGraceMinutes, before.tempCooldownHours, before.id],
      })
      await getSiteSettings(true)
    }
  })
})
