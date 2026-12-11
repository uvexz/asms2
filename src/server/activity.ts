import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import { userActivity } from '#/db/schema'
import { logError } from '#/server/errors'

import { clientIp, userAgent } from './auth/request-meta'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

export interface UserActivityMeta {
  /** 显式来源；不传时从当前请求头解析（后台任务里会得到 undefined） */
  ip?: string | null
  userAgent?: string | null
  createdAt?: Date
}

/**
 * 记录一条用户操作日志。
 *
 * 这是「旁路」写入：日志失败绝不影响登录、建箱、发信等主流程，只记一条错误日志。
 * 因此调用方不需要 try/catch，也不要在事务里依赖它的结果。
 *
 * 不要记录邮件正文、验证码、API Key 明文等敏感内容；只放排查所需的标识与状态。
 */
export async function recordUserActivity(
  userId: string,
  action: string,
  detail?: Record<string, unknown> | null,
  meta?: UserActivityMeta,
): Promise<void> {
  if (!userId) return
  try {
    await db.insert(userActivity).values({
      id: idPart(),
      userId,
      action,
      detailJson: detail ? JSON.stringify(detail).slice(0, 5000) : null,
      ip: meta?.ip ?? clientIp(),
      userAgent: meta?.userAgent ?? userAgent(),
      createdAt: meta?.createdAt ?? new Date(),
    })
  } catch (error) {
    logError('[asms2] user activity write failed:', error)
  }
}
