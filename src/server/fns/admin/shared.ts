import { customAlphabet } from 'nanoid'
import { db } from '#/db/client'
import { auditLog } from '#/db/schema'
import { clientIp, userAgent } from '#/server/auth/guards'

export const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

export async function audit(
  actorId: string,
  action: string,
  targetType?: string,
  targetId?: string,
  meta?: unknown,
) {
  await db.insert(auditLog).values({
    id: idPart(),
    actorUserId: actorId,
    actorRole: 'admin',
    action,
    targetType,
    targetId,
    metaJson: meta ? JSON.stringify(meta).slice(0, 5000) : null,
    ip: clientIp(),
    userAgent: userAgent(),
    createdAt: new Date(),
  })
}
