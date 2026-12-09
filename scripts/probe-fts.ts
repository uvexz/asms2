/**
 * 验证目标库（本地或 Turso）是否支持 FTS5 trigram。用完即删，不改业务表。
 *   DATABASE_URL=libsql://xxx.turso.io DATABASE_AUTH_TOKEN=... bun scripts/probe-fts.ts
 */
import { createClient } from '@libsql/client'

import '#/server/env'

const url = process.env.DATABASE_URL ?? 'file:./data/asms2.db'
const c = createClient({
  url,
  authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
})
const table = `_fts_probe_${Date.now()}`

try {
  const v = await c.execute('select sqlite_version() v')
  console.log('target:', url.replace(/\?.*$/, ''), 'sqlite', v.rows[0]?.v)
  await c.execute(
    `CREATE VIRTUAL TABLE ${table} USING fts5(subject, body, tokenize='trigram')`,
  )
  await c.execute({
    sql: `INSERT INTO ${table} VALUES (?, ?)`,
    args: ['你好', '您的验证码是 123456'],
  })
  const r = await c.execute(
    `SELECT snippet(${table},1,'[',']','…',8) s FROM ${table} WHERE ${table} MATCH '验证码'`,
  )
  console.log(
    r.rows.length === 1 ? '✅ FTS5 trigram 可用:' : '⚠️ 建表成功但未命中:',
    r.rows[0]?.s,
  )
} catch (e) {
  console.log('❌ 不支持:', e instanceof Error ? e.message : e)
  process.exitCode = 1
} finally {
  await c.execute(`DROP TABLE IF EXISTS ${table}`).catch(() => undefined)
}
