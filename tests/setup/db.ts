import { migrate } from 'drizzle-orm/libsql/migrator'

import { client, db } from '#/db/client'

export const TEST_USER = 'u_test'
export const TEST_DOMAIN = 'd_test'
export const TEST_PROVIDER = 'p_test'

let ready: Promise<void> | null = null

/**
 * 按 PRAGMA table_info 插入一行：只填 NOT NULL 且无默认值的列，其余走默认。
 * schema 加列时夹具不用跟着改。
 */
export async function insertFixture(
  table: string,
  values: Record<string, string | number>,
): Promise<void> {
  const info = await client.execute(`PRAGMA table_info("${table}")`)
  const row: Record<string, string | number> = { ...values }
  for (const col of info.rows) {
    const name = String(col.name)
    if (name in row) continue
    if (
      Number(col.notnull) === 1 &&
      col.dflt_value === null &&
      Number(col.pk) === 0
    ) {
      const type = String(col.type).toUpperCase()
      row[name] = type.includes('INT')
        ? Math.floor(Date.now() / 1000)
        : `${table}_${name}`
    }
  }
  const cols = Object.keys(row)
  await client.execute({
    sql: `INSERT OR IGNORE INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')})
          VALUES (${cols.map(() => '?').join(', ')})`,
    args: cols.map((c) => row[c]),
  })
}

/** 对当前 worker 的临时库跑全部迁移（顺带校验迁移链可从零执行），并写入外键夹具。 */
export function setupTestDb(): Promise<void> {
  ready ??= (async () => {
    await migrate(db, { migrationsFolder: './drizzle' })
    await insertFixture('user', {
      id: TEST_USER,
      email: 'test@example.com',
      name: 'test',
    })
    await insertFixture('provider_config', { id: TEST_PROVIDER })
    await insertFixture('domain', {
      id: TEST_DOMAIN,
      hostname: 't.local',
      provider_config_id: TEST_PROVIDER,
    })
  })()
  return ready
}

export async function truncate(...tables: string[]): Promise<void> {
  for (const table of tables) {
    await client.execute(`DELETE FROM "${table}"`)
  }
}

export { client, db }
