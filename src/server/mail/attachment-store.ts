import { eq } from 'drizzle-orm'

import { db } from '#/db/client'
import { attachment } from '#/db/schema'
import { logError } from '#/server/errors'
import type { InboundAttachmentMeta } from '#/server/providers'
import { getActiveStorage } from '#/server/storage/config'
import { putObject } from '#/server/storage/s3'

const UPLOAD_CONCURRENCY = 4

/**
 * 入站时就带了 base64 的附件（AhaSend / VPS 没有回查接口）在这里转存。
 * best-effort：未开启存储、超限或上传失败都只记日志，不影响收件。
 *
 * 上传用有界并发打满 S3 网络等待；成功的 storageKey 用一次 db.batch 回写，
 * 避免 N 个附件在远程 Turso 上串行产生 N 次独立 UPDATE 往返。
 */
export async function storeInlineAttachments(
  messageId: string,
  metas: InboundAttachmentMeta[],
  ids: string[],
): Promise<number> {
  if (!metas.some((item) => item.inlineBase64)) return 0
  const storage = await getActiveStorage()
  if (!storage) return 0
  const { settings, row } = storage

  const candidates = metas.flatMap((meta, index) => {
    const id = ids[index]
    const base64 = meta.inlineBase64
    if (!base64 || !id) return []
    return [{ id, base64, contentType: meta.contentType }]
  })
  if (candidates.length === 0) return 0

  const uploaded: { id: string; key: string }[] = []
  let cursor = 0

  async function worker(): Promise<void> {
    while (cursor < candidates.length) {
      const { base64, id, contentType } = candidates[cursor]
      cursor += 1
      try {
        const body = new Uint8Array(Buffer.from(base64, 'base64'))
        if (body.byteLength === 0 || body.byteLength > row.maxAttachmentBytes) {
          continue
        }
        const key = `${row.keyPrefix}${messageId}/${id}`
        await putObject(
          settings,
          key,
          body,
          contentType || 'application/octet-stream',
        )
        uploaded.push({ id, key })
      } catch (error) {
        logError('[attachment] 入站附件转存失败:', error)
      }
    }
  }

  const workerCount = Math.min(UPLOAD_CONCURRENCY, candidates.length)
  await Promise.all(Array.from({ length: workerCount }, () => worker()))

  if (uploaded.length === 0) return 0
  try {
    await db.batch(
      uploaded.map((item) =>
        db
          .update(attachment)
          .set({ storageKey: item.key })
          .where(eq(attachment.id, item.id)),
      ) as never,
    )
  } catch (error) {
    logError('[attachment] 批量回写 storageKey 失败:', error)
    return 0
  }

  return uploaded.length
}
