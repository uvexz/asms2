import { eq } from 'drizzle-orm'

import { db } from '#/db/client'
import { attachment } from '#/db/schema'
import { logError } from '#/server/errors'
import type { InboundAttachmentMeta } from '#/server/providers'
import { getActiveStorage } from '#/server/storage/config'
import { putObject } from '#/server/storage/s3'

/**
 * 入站时就带了 base64 的附件（AhaSend 没有回查接口）在这里转存。
 * best-effort：未开启存储、超限或上传失败都只记日志，不影响收件。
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

  let stored = 0
  for (const [index, meta] of metas.entries()) {
    const id = ids[index]
    if (!meta.inlineBase64 || !id) continue
    try {
      const body = new Uint8Array(Buffer.from(meta.inlineBase64, 'base64'))
      if (body.byteLength === 0 || body.byteLength > row.maxAttachmentBytes) {
        continue
      }
      const key = `${row.keyPrefix}${messageId}/${id}`
      await putObject(
        settings,
        key,
        body,
        meta.contentType || 'application/octet-stream',
      )
      await db
        .update(attachment)
        .set({ storageKey: key })
        .where(eq(attachment.id, id))
      stored += 1
    } catch (error) {
      logError('[attachment] 入站附件转存失败:', error)
    }
  }
  return stored
}
