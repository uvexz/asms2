import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq, gt, isNotNull, ne, sql } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'
import { z } from 'zod'

import { db } from '#/db/client'
import {
  account,
  auditLog,
  authProvider,
  passkey,
  session as sessionTable,
  user as userTable,
} from '#/db/schema'
import { purgeUserAccount } from '#/server/account/purge'
import {
  clientIp,
  getFreshSession,
  requireUser,
  userAgent,
  verifyCurrentPassword,
} from '#/server/auth/guards'
import { accountKind, accountLabel } from '#/server/auth/provider-labels'
import type { LoginAccountKind } from '#/server/auth/provider-labels'
import { countUsableLoginMethods } from '#/server/auth'
import { AppError, attempt } from '#/server/errors'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

export interface SsoAccountView {
  /** `account.id`，解绑时按它定位 */
  id: string
  providerId: string
  label: string
  kind: LoginAccountKind
  linkedAt: number
  /** 管理员已停用该登录方式；仍可解绑，但不能再用来登录 */
  enabled: boolean
  /** 邮箱密码不在这里解绑；解绑后至少要剩一种登录方式 */
  removable: boolean
}

export interface SsoBindOption {
  providerId: string
  label: string
  kind: LoginAccountKind
}

async function countPasskeys(userId: string) {
  const rows = await db
    .select({ count: sql<number>`count(*)` })
    .from(passkey)
    .where(eq(passkey.userId, userId))
  return Number(rows[0]?.count ?? 0)
}

/** 当前用户已绑定的登录账号 + 还能绑定的第三方登录方式 */
export const listSsoAccountsFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      const user = await requireUser()
      const [rows, providers, passkeyCount] = await Promise.all([
        db
          .select({
            id: account.id,
            providerId: account.providerId,
            createdAt: account.createdAt,
          })
          .from(account)
          .where(eq(account.userId, user.id))
          .orderBy(account.createdAt),
        db
          .select({
            providerId: authProvider.providerId,
            displayName: authProvider.displayName,
            kind: authProvider.kind,
            enabled: authProvider.enabled,
          })
          .from(authProvider)
          .orderBy(authProvider.sortOrder, authProvider.createdAt),
        countPasskeys(user.id),
      ])

      const providerById = new Map(
        providers.map((row) => [row.providerId, row]),
      )
      // 只统计「当前真正可用」的登录方式；被管理员停用的 provider 行
      // 仍留在 account 表里，但不能再登录，不能算进剩余方式。
      const usableMethods = await countUsableLoginMethods(user.id)

      const accounts: SsoAccountView[] = rows.map((row) => {
        // credential 对应 auth_provider 里的 email 行
        const provider =
          providerById.get(row.providerId) ??
          (row.providerId === 'credential'
            ? providerById.get('email')
            : undefined)
        return {
          id: row.id,
          providerId: row.providerId,
          label: accountLabel(row.providerId, provider?.displayName),
          kind: accountKind(row.providerId, provider?.kind),
          linkedAt: row.createdAt.getTime(),
          // 认证方式被管理员删除后，account 行仍在，只是不能再用来登录
          enabled: provider ? Boolean(provider.enabled) : false,
          removable:
            row.providerId !== 'credential' &&
            (provider?.enabled ? usableMethods - 1 >= 1 : usableMethods >= 1),
        }
      })

      const linked = new Set(rows.map((row) => row.providerId))
      const bindable: SsoBindOption[] = providers
        .filter(
          (row) =>
            row.enabled &&
            row.kind !== 'email' &&
            row.kind !== 'passkey' &&
            !linked.has(row.providerId),
        )
        .map((row) => ({
          providerId: row.providerId,
          label: accountLabel(row.providerId, row.displayName),
          kind: accountKind(row.providerId, row.kind),
        }))

      return { accounts, bindable, passkeyCount }
    }),
)

/** 解绑第三方账号；不允许解掉最后一种登录方式 */
export const unlinkSsoAccountFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z.object({ accountId: z.string().min(1).max(64) }).parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireUser()
      const rows = await db
        .select({ id: account.id, providerId: account.providerId })
        .from(account)
        .where(eq(account.userId, user.id))

      const target = rows.find((row) => row.id === data.accountId)
      if (!target) throw new AppError('not_found', '账号不存在', 404)
      if (target.providerId === 'credential') {
        throw new AppError('validation_failed', '邮箱密码不能在这里解绑')
      }

      const remaining = await countUsableLoginMethods(user.id, {
        excludeAccountId: target.id,
      })
      if (remaining < 1) {
        throw new AppError(
          'conflict',
          '至少保留一种登录方式，请先绑定其他账号或添加 Passkey',
        )
      }

      // 带上 userId 兜底：即使 id 猜对也不能动别人的账号
      await db
        .delete(account)
        .where(and(eq(account.id, target.id), eq(account.userId, user.id)))

      await db.insert(auditLog).values({
        id: idPart(),
        actorUserId: user.id,
        actorRole: user.role ?? 'user',
        action: 'account.unlink',
        targetType: 'account',
        targetId: target.id,
        metaJson: JSON.stringify({ providerId: target.providerId }),
        ip: clientIp(),
        userAgent: userAgent(),
        createdAt: new Date(),
      })

      return { id: target.id }
    }),
  )

/* ------------------------------------------------------------- 登录设备 */

export interface SessionView {
  id: string
  ipAddress: string | null
  userAgent: string | null
  createdAt: number
  updatedAt: number | null
  expiresAt: number
}

/**
 * 自建会话列表。
 *
 * 不走 Better Auth 的 `/list-sessions`：该端点要求「新鲜会话」
 * （freshAge），而本站会话有效 30 天、每天续期但 `createdAt` 不变，
 * 登录满 1 天后设备列表必然 403。这里直接按 `userId` 读 session 表，
 * 不返回 token，撤销按 session id 走，权限仍由 `requireUser` 保证。
 */
export const listSessionsFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      const user = await requireUser()
      let current: { session: { id: string } } | null = null
      try {
        current = await getFreshSession()
      } catch {
        current = null
      }
      const rows = await db
        .select({
          id: sessionTable.id,
          ipAddress: sessionTable.ipAddress,
          userAgent: sessionTable.userAgent,
          createdAt: sessionTable.createdAt,
          updatedAt: sessionTable.updatedAt,
          expiresAt: sessionTable.expiresAt,
        })
        .from(sessionTable)
        .where(
          and(
            eq(sessionTable.userId, user.id),
            gt(sessionTable.expiresAt, new Date()),
          ),
        )
        .orderBy(desc(sessionTable.createdAt))

      return {
        currentSessionId: current?.session.id ?? null,
        rows: rows.map((row) => ({
          id: row.id,
          ipAddress: row.ipAddress,
          userAgent: row.userAgent,
          createdAt: row.createdAt.getTime(),
          updatedAt: row.updatedAt.getTime(),
          expiresAt: row.expiresAt.getTime(),
        })) satisfies SessionView[],
      }
    }),
)

export const revokeSessionFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z.object({ id: z.string().min(1).max(64) }).parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireUser()
      const current = (await getFreshSession().catch(() => null)) as {
        session: { id: string }
      } | null
      if (current?.session.id === data.id) {
        throw new AppError(
          'validation_failed',
          '不能在这里退出当前设备，请使用退出登录',
        )
      }
      const removed = await db
        .delete(sessionTable)
        .where(
          and(eq(sessionTable.id, data.id), eq(sessionTable.userId, user.id)),
        )
        .returning({ id: sessionTable.id })
      if (removed.length === 0) {
        throw new AppError('not_found', '会话不存在', 404)
      }
      return { id: data.id }
    }),
  )

export const revokeOtherSessionsFn = createServerFn({
  method: 'POST',
}).handler(async () =>
  attempt(async () => {
    const user = await requireUser()
    const current = (await getFreshSession().catch(() => null)) as {
      session: { id: string }
    } | null
    const removed = await db
      .delete(sessionTable)
      .where(
        and(
          eq(sessionTable.userId, user.id),
          current?.session.id
            ? ne(sessionTable.id, current.session.id)
            : undefined,
        ),
      )
      .returning({ id: sessionTable.id })
    return { revoked: removed.length }
  }),
)

/* --------------------------------------------------------------- 注销账号 */

/** 账号是否存在可校验的登录密码；纯 OAuth / Passkey 账号没有 */
async function hasCredentialPassword(userId: string) {
  const rows = await db
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.userId, userId),
        eq(account.providerId, 'credential'),
        isNotNull(account.password),
      ),
    )
    .limit(1)
  return rows.length > 0
}

/**
 * 注销当前账号（不可恢复）。
 *
 * 三道门，缺一不可：
 *   1. `confirmations` 必须为 3 —— 前端逐步收集三次「同意」，服务端只接受已完成的；
 *   2. 输入的邮箱必须与当前账号一致 —— 防止误点、也防止 CSRF 之外的脚本化误调用；
 *   3. 有密码的账号必须再次输入当前密码 —— 会话被劫持时不能凭 cookie 删号。
 *
 * 纯 OAuth / Passkey 账号没有密码可校验，第 3 条自动跳过；此时第 2 条与三次确认
 * 是唯一的护栏，所以前端不能把「输入邮箱」做成可跳过的步骤。
 */
export const deleteAccountFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        confirmations: z.literal(3),
        email: z.string().trim().min(1).max(320),
        password: z.string().min(1).max(200).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const current = await requireUser()

      if (
        data.email.trim().toLowerCase() !== current.email.trim().toLowerCase()
      ) {
        throw new AppError('validation_failed', '输入的邮箱与当前账号不一致')
      }

      if (await hasCredentialPassword(current.id)) {
        if (!data.password) {
          throw new AppError('validation_failed', '请输入当前登录密码')
        }
        if (!(await verifyCurrentPassword(data.password))) {
          throw new AppError('validation_failed', '密码不正确')
        }
      }

      // 最后一个未封禁管理员注销后管理面会永久锁死，与 adminUpdateUserFn 同一口径
      if (current.role === 'admin') {
        const row = (
          await db
            .select({ count: sql<number>`count(*)` })
            .from(userTable)
            .where(
              and(
                eq(userTable.role, 'admin'),
                sql`coalesce(${userTable.banned}, 0) = 0`,
              ),
            )
        ).at(0)
        if (Number(row?.count ?? 0) <= 1) {
          throw new AppError(
            'conflict',
            '你是最后一个未封禁的管理员，请先指定其他管理员再注销',
            409,
          )
        }
      }

      const result = await purgeUserAccount(current.id)

      // user 行已删除，actorUserId 留空（外键 onDelete set null），身份记进 meta
      await db.insert(auditLog).values({
        id: idPart(),
        actorUserId: null,
        actorRole: 'user',
        action: 'account.self_delete',
        targetType: 'user',
        targetId: current.id,
        metaJson: JSON.stringify({
          email: current.email,
          messages: result.messages,
          mailboxes: result.mailboxes,
          attachments: result.attachments,
        }).slice(0, 5000),
        ip: clientIp(),
        userAgent: userAgent(),
        createdAt: new Date(),
      })

      return result
    }),
  )
