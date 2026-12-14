import { config } from 'dotenv'

/**
 * 开发态兜底：Vite 只会把 .env* 注入 import.meta.env，
 * 服务端代码需要 process.env，这里补一次（生产环境变量已存在时跳过）。
 */
if (!process.env.DATABASE_URL) {
  config({ path: ['.env.local', '.env'] })
}

let envChecked = false

/**
 * 生产环境启动期配置校验。
 *
 * 缺变量时当前实现会静默落到本地 SQLite / localhost，或接受 .env.example
 * 里的占位密钥；部署平台不会报错，但线上数据与认证实际是不可用/可伪造的。
 * 这里在第一次请求时 fail fast（不在构建期执行，避免把 CI 构建卡住）。
 */
export function assertEnvConfig(): void {
  if (envChecked) return
  if (process.env.NODE_ENV !== 'production') {
    envChecked = true
    return
  }

  const missing = [
    'DATABASE_URL',
    'BETTER_AUTH_URL',
    'BETTER_AUTH_SECRET',
    'SECRET_ENCRYPTION_KEY',
    'CRON_SECRET',
  ].filter((key) => !process.env[key]?.trim())
  if (missing.length > 0) {
    throw new Error(`生产环境缺少必需变量：${missing.join(', ')}`)
  }

  const invalid = (key: string) => {
    const value = process.env[key] ?? ''
    return (
      /^replace-with-/i.test(value) ||
      /^changeme/i.test(value) ||
      value.includes('not_real')
    )
  }
  for (const key of [
    'BETTER_AUTH_SECRET',
    'SECRET_ENCRYPTION_KEY',
    'CRON_SECRET',
  ]) {
    if (invalid(key)) {
      throw new Error(`${key} 仍是示例占位值，请在部署前替换`)
    }
  }

  const authSecret = process.env.BETTER_AUTH_SECRET ?? ''
  if (authSecret.length < 32) {
    throw new Error('BETTER_AUTH_SECRET 至少需要 32 个字符')
  }
  const encryptionRaw = process.env.SECRET_ENCRYPTION_KEY ?? ''
  const encryptionKey = Buffer.from(encryptionRaw, 'base64')
  if (encryptionKey.length !== 32) {
    throw new Error('SECRET_ENCRYPTION_KEY 必须是 32 字节的 base64')
  }
  if ((process.env.CRON_SECRET ?? '').length < 16) {
    throw new Error('CRON_SECRET 至少需要 16 个字符')
  }

  let authUrl: URL
  try {
    authUrl = new URL(process.env.BETTER_AUTH_URL ?? '')
  } catch {
    throw new Error('BETTER_AUTH_URL 不是合法 URL')
  }
  if (authUrl.protocol !== 'https:') {
    throw new Error('生产环境 BETTER_AUTH_URL 必须使用 https')
  }
  if (
    authUrl.hostname === 'localhost' ||
    authUrl.hostname === '127.0.0.1' ||
    authUrl.hostname === '::1'
  ) {
    throw new Error('生产环境 BETTER_AUTH_URL 不能指向 localhost')
  }

  if ((process.env.DATABASE_URL ?? '').startsWith('file:')) {
    console.warn(
      '[asms2] 生产环境使用本地 SQLite 文件：请确认数据目录是持久化卷，且已纳入备份',
    )
  }
  envChecked = true
}
