import { eq } from 'drizzle-orm'

import { db } from '#/db/client'
import { user } from '#/db/schema'
import type { SessionUser } from '#/server/auth/guards'
import { getAuth } from '#/server/auth'
import { AppError } from '#/server/errors'
import { isEmailVerificationSatisfied } from '#/server/settings'

/**
 * 对外 REST API 的鉴权：x-api-key → Better Auth apiKey 插件校验 → 用户。
 * Key 的 metadata.mailboxId 存在时，可在后续限制到单邮箱。
 */
export interface ApiKeyAuth {
  user: SessionUser
  /** metadata.mailboxId：绑定单个邮箱的 Key */
  mailboxId?: string
  /** metadata.scope === 'agent' 时为 'agent'：只能创建与操作 Agent 邮箱；否则为 'full' */
  scope: 'agent' | 'full'
}

export async function authenticateApiKey(
  request: Request,
): Promise<ApiKeyAuth> {
  const key =
    request.headers.get('x-api-key') ??
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '')

  if (!key) {
    throw new AppError('unauthorized', '缺少 x-api-key', 401)
  }

  const auth = await getAuth()
  const result = await (
    auth.api as unknown as {
      verifyApiKey: (input: { body: { key: string } }) => Promise<{
        valid?: boolean
        error?: { message?: string; code?: string }
        key?: { referenceId?: string; metadata?: unknown }
      }>
    }
  ).verifyApiKey({ body: { key } })

  if (!result.valid || !result.key?.referenceId) {
    if (result.error?.code === 'RATE_LIMITED') {
      throw new AppError(
        'rate_limited',
        result.error.message ?? 'API Key 请求过于频繁',
        429,
      )
    }
    throw new AppError(
      'unauthorized',
      result.error?.message ?? 'API Key 无效',
      401,
    )
  }

  const row = (
    await db
      .select()
      .from(user)
      .where(eq(user.id, result.key.referenceId))
      .limit(1)
  ).at(0)

  if (!row || row.banned) {
    throw new AppError('forbidden', '账号不可用', 403)
  }
  if (!(await isEmailVerificationSatisfied(row.emailVerified))) {
    throw new AppError('forbidden', '请先在网页完成邮箱验证', 403)
  }

  const metadata = parseApiKeyMetadata(result.key.metadata)
  let mailboxId: string | undefined
  if (metadata && 'mailboxId' in metadata) {
    const value = metadata.mailboxId
    if (typeof value === 'string' && value) mailboxId = value
  }
  const scope = metadata?.scope === 'agent' ? 'agent' : 'full'

  return {
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      image: row.image,
      role: row.role,
      emailVerified: row.emailVerified,
      mailboxLimit: row.mailboxLimit,
      sendLimit: row.sendLimit,
      levelId: row.levelId,
    },
    mailboxId,
    scope,
  }
}

function parseApiKeyMetadata(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null
    } catch {
      return null
    }
  }
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null
}

/**
 * API Key 作用域守卫（纯函数，便于单元测试）：
 * - metadata.mailboxId 存在时，只能访问该邮箱；
 * - metadata.scope === 'agent' 时，只能访问 kind === 'agent' 的邮箱。
 */
export function assertApiKeyMailboxScope(
  auth: Pick<ApiKeyAuth, 'mailboxId' | 'scope'>,
  box: { id: string; kind: string },
): void {
  if (auth.mailboxId && auth.mailboxId !== box.id) {
    throw new AppError('forbidden', '该 API Key 无权访问此邮箱', 403)
  }
  if (auth.scope === 'agent' && box.kind !== 'agent') {
    throw new AppError(
      'forbidden',
      'Agent 专用 API Key 只能访问 Agent 邮箱',
      403,
    )
  }
}

/** 新建邮箱前的 Key 守卫：绑定单邮箱的 Key 不能新建；Agent Key 只能建 kind='agent'。 */
export function assertApiKeyCanCreateMailbox(
  auth: Pick<ApiKeyAuth, 'mailboxId' | 'scope'>,
  kind: 'permanent' | 'temp' | 'agent',
): void {
  if (auth.mailboxId) {
    throw new AppError(
      'forbidden',
      '该 API Key 绑定了单个邮箱，不能新建邮箱',
      403,
    )
  }
  if (auth.scope === 'agent' && kind !== 'agent') {
    throw new AppError(
      'forbidden',
      'Agent 专用 API Key 只能创建 Agent 邮箱',
      403,
    )
  }
}
