import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll } from 'vitest'

/**
 * 必须在任何 #/db/client 导入之前设置：client 在模块顶层读取 DATABASE_URL。
 * 每个 worker 一个临时库文件；env.ts 检测到 DATABASE_URL 已存在就不会读 .env.local。
 */
const dbFile = join(
  tmpdir(),
  `asms2-test-${process.pid}-${randomBytes(4).toString('hex')}.db`,
)

process.env.DATABASE_URL = `file:${dbFile}`
process.env.DATABASE_AUTH_TOKEN = ''
process.env.SECRET_ENCRYPTION_KEY ??= randomBytes(32).toString('base64')
process.env.BETTER_AUTH_SECRET ??= randomBytes(32).toString('hex')
process.env.BETTER_AUTH_URL ??= 'http://127.0.0.1:3000'
process.env.CRON_SECRET ??= 'test-cron-secret'

afterAll(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(dbFile + suffix, { force: true })
  }
})
