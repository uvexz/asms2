import { eq } from 'drizzle-orm'

import { db } from '#/db/client'
import { storageConfig } from '#/db/schema'
import { decryptSecret } from '#/server/crypto/secret-box'

import type { S3Settings } from './s3'

export type StorageRow = typeof storageConfig.$inferSelect

/** 多实例下最多 30s 生效延迟，与站点配置一致 */
const TTL_MS = 30_000
let cache: { row: StorageRow | null; at: number } | null = null

export async function getStorageRow(force = false): Promise<StorageRow | null> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.row
  const row =
    (
      await db
        .select()
        .from(storageConfig)
        .where(eq(storageConfig.id, 'default'))
        .limit(1)
    ).at(0) ?? null
  cache = { row, at: Date.now() }
  return row
}

export function invalidateStorageCache(): void {
  cache = null
}

export function toS3Settings(row: StorageRow): S3Settings | null {
  if (
    !row.endpoint ||
    !row.bucket ||
    !row.accessKeyId ||
    !row.secretAccessKeyEnc
  ) {
    return null
  }
  return {
    endpoint: row.endpoint,
    region: row.region,
    bucket: row.bucket,
    accessKeyId: row.accessKeyId,
    secretAccessKey: decryptSecret(row.secretAccessKeyEnc),
    forcePathStyle: row.forcePathStyle,
  }
}

export async function getActiveStorage(): Promise<{
  settings: S3Settings
  row: StorageRow
} | null> {
  const row = await getStorageRow()
  if (!row?.enabled) return null
  const settings = toS3Settings(row)
  return settings ? { settings, row } : null
}

export async function isAttachmentDownloadEnabled(): Promise<boolean> {
  return (await getActiveStorage()) !== null
}
