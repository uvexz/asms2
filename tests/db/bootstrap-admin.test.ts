import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { TEST_USER, client, setupTestDb } from '../setup/db'

const { promoteBootstrapAdmin } = await import('#/server/auth')

const TARGET = 'owner@example.com'

beforeAll(async () => {
  await setupTestDb()
  await client.execute({
    sql: 'INSERT OR IGNORE INTO user (id, email, name, role, email_verified) VALUES (?, ?, ?, ?, 0)',
    args: ['u_owner', TARGET, 'owner', 'user'],
  })
})

beforeEach(async () => {
  vi.stubEnv('BOOTSTRAP_ADMIN_EMAIL', TARGET)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await client.execute("UPDATE user SET role = 'user'")
  await client.execute('UPDATE user SET email_verified = 0 WHERE id = ?', [
    'u_owner',
  ])
})

async function roleOf(id: string) {
  const r = await client.execute('SELECT role FROM user WHERE id = ?', [id])
  return String(r.rows[0]?.role)
}

describe('引导管理员提权', () => {
  it('未验证邮箱不提权，即使站点未开启邮箱验证', async () => {
    await promoteBootstrapAdmin()
    expect(await roleOf('u_owner')).toBe('user')
    expect(await roleOf(TEST_USER)).toBe('user')
  })

  it('验证完成后才提权', async () => {
    await client.execute('UPDATE user SET email_verified = 1 WHERE id = ?', [
      'u_owner',
    ])
    await promoteBootstrapAdmin()
    expect(await roleOf('u_owner')).toBe('admin')
  })

  it('已有管理员时不再重复提权', async () => {
    await client.execute("UPDATE user SET role = 'admin' WHERE id = ?", [
      TEST_USER,
    ])
    await client.execute('UPDATE user SET email_verified = 1 WHERE id = ?', [
      'u_owner',
    ])
    await promoteBootstrapAdmin()
    expect(await roleOf('u_owner')).toBe('user')
  })
})
