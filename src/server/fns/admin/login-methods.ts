import { createServerFn } from '@tanstack/react-start'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db/client'
import { authProvider, siteSettings } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { isLoginMethodUsable } from '#/server/auth/provider-labels'
import { invalidateAuthCache } from '#/server/auth'
import { invalidatePublicLoginConfig } from '#/server/auth/public-providers'
import { exemptExistingUsersFromVerification } from '#/server/auth/verification'
import { encryptSecret } from '#/server/crypto/secret-box'
import { AppError, attempt } from '#/server/errors'
import { canSendSystemMail } from '#/server/mail/system'
import { normalizeApiBaseUrl } from '#/server/mail/provider-url'
import {
  bumpAuthConfigVersion,
  bumpSiteSettingsVersion,
  getSiteSettings,
} from '#/server/settings'
import {
  MAX_REGISTRATION_DOMAINS,
  parseEmailDomainList,
  parseStoredEmailDomains,
  serializeEmailDomains,
} from '#/lib/email-domain'

import { idPart, audit } from './shared'

const LOGIN_METHOD_KINDS = [
  'email',
  'google',
  'github',
  'oidc',
  'passkey',
] as const
type LoginMethodKind = (typeof LOGIN_METHOD_KINDS)[number]

const LOGIN_METHOD_NAMES: Record<LoginMethodKind, string> = {
  email: '邮箱密码',
  google: 'Google',
  github: 'GitHub',
  oidc: '通用 OIDC',
  passkey: 'Passkey',
}

const OAUTH_METHOD_KINDS = new Set<LoginMethodKind>([
  'google',
  'github',
  'oidc',
])

function isOAuthMethod(kind: LoginMethodKind) {
  return OAUTH_METHOD_KINDS.has(kind)
}

/** OIDC 的 providerId 会成为回调路径段，只允许小写字母、数字与中划线 */
const PROVIDER_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/
/** 内置登录方式占用的 ID，不能被 OIDC 复用 */
const RESERVED_PROVIDER_IDS = new Set<string>([
  'email',
  'google',
  'github',
  'passkey',
])

function normalizeOidcProviderId(raw: string | undefined): string {
  const value = raw?.trim().toLowerCase() ?? ''
  if (!value) {
    throw new AppError('validation_failed', '请填写回调标识（providerId）')
  }
  if (!PROVIDER_ID_PATTERN.test(value)) {
    throw new AppError(
      'validation_failed',
      '回调标识只能包含小写字母、数字和中划线，长度 1–40',
    )
  }
  if (RESERVED_PROVIDER_IDS.has(value)) {
    throw new AppError(
      'validation_failed',
      `「${value}」是内置登录方式的保留标识`,
    )
  }
  return value
}

async function countUsableLoginMethods() {
  const rows = await db.select().from(authProvider)
  return rows.filter(isLoginMethodUsable).length
}

async function invalidateLoginMethodCaches() {
  await bumpAuthConfigVersion()
  invalidateAuthCache()
  invalidatePublicLoginConfig()
}

export const adminListLoginMethodsFn = createServerFn({
  method: 'GET',
}).handler(async () =>
  attempt(async () => {
    await requireAdmin()
    const [rows, settings, canSend] = await Promise.all([
      db
        .select()
        .from(authProvider)
        .orderBy(authProvider.sortOrder, authProvider.createdAt),
      getSiteSettings(true),
      canSendSystemMail(),
    ])
    return {
      // OAuth 回调地址必须以 Better Auth 的 baseURL 为准,这里回传后由前端拼接展示
      authBaseUrl: process.env.BETTER_AUTH_URL?.replace(/\/$/, '') ?? null,
      methods: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        providerId: row.providerId,
        displayName: row.displayName,
        enabled: row.enabled,
        clientId: row.clientId,
        hasSecret: Boolean(row.clientSecretEnc),
        issuer: row.issuer,
        scopes: row.scopes,
      })),
      emailVerification: {
        enabled: settings.emailVerificationRequired,
        canSend,
      },
      emailDomainWhitelist: {
        enabled: settings.emailDomainWhitelistEnabled,
        domains: parseStoredEmailDomains(settings.emailDomainWhitelistJson),
      },
    }
  }),
)

const createLoginMethodSchema = z.object({
  kind: z.enum(LOGIN_METHOD_KINDS),
  /** 仅 OIDC 使用：自定义回调标识 /api/auth/callback/{providerId} */
  providerId: z.string().max(40).optional(),
  displayName: z.string().min(1).max(40).optional(),
  clientId: z.string().max(300).nullable().optional(),
  clientSecret: z.string().max(300).optional(),
  issuer: z.string().max(300).nullable().optional(),
  scopes: z.string().max(200).nullable().optional(),
})

export const adminCreateLoginMethodFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => createLoginMethodSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()

      const kind = data.kind
      const oauth = isOAuthMethod(kind)
      const providerId =
        kind === 'oidc' ? normalizeOidcProviderId(data.providerId) : kind

      const existing = (
        await db
          .select({ id: authProvider.id })
          .from(authProvider)
          .where(eq(authProvider.providerId, providerId))
          .limit(1)
      ).at(0)
      if (existing) {
        throw new AppError('conflict', '该回调标识已被使用', 409)
      }

      if (oauth) {
        if (!data.clientId?.trim()) {
          throw new AppError('validation_failed', '请填写 Client ID')
        }
        if (!data.clientSecret?.trim()) {
          throw new AppError('validation_failed', '请填写 Client Secret')
        }
        if (kind === 'oidc' && !data.issuer?.trim()) {
          throw new AppError('validation_failed', '请填写 OIDC Issuer')
        }
      }

      const id = idPart()
      await db.insert(authProvider).values({
        id,
        kind,
        providerId,
        displayName: data.displayName?.trim() || LOGIN_METHOD_NAMES[kind],
        enabled: true,
        clientId: oauth ? (data.clientId?.trim() ?? null) : null,
        clientSecretEnc:
          oauth && data.clientSecret ? encryptSecret(data.clientSecret) : null,
        // issuer 会拼成 discoveryUrl 交给 Better Auth 去 fetch，与服务商 apiBaseUrl
        // 同属「管理员可填、但会被服务端请求的地址」，因此复用同一套 SSRF 校验
        // （https + 拒绝本机/内网），避免两处策略不一致（审计 M2）。
        issuer:
          kind === 'oidc' ? (normalizeApiBaseUrl(data.issuer) ?? null) : null,
        scopes: oauth ? data.scopes?.trim() || null : null,
        sortOrder: LOGIN_METHOD_KINDS.indexOf(kind),
        createdAt: new Date(),
        updatedAt: new Date(),
        updatedBy: actor.id,
      })

      await invalidateLoginMethodCaches()
      await audit(actor.id, 'login_method.create', 'auth_provider', id, {
        kind,
        providerId,
      })
      return { id, kind, providerId }
    }),
  )

export const adminUpdateLoginMethodFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        id: z.string(),
        enabled: z.boolean().optional(),
        displayName: z.string().min(1).max(40).optional(),
        clientId: z.string().max(300).nullable().optional(),
        clientSecret: z.string().max(300).optional(),
        issuer: z.string().max(300).nullable().optional(),
        scopes: z.string().max(200).nullable().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const row = (
        await db
          .select()
          .from(authProvider)
          .where(eq(authProvider.id, data.id))
          .limit(1)
      ).at(0)
      if (!row) throw new AppError('not_found', '登录方式不存在', 404)

      const kind = row.kind as LoginMethodKind
      const oauth = isOAuthMethod(kind)
      const nextEnabled = data.enabled ?? row.enabled
      const nextClientId =
        data.clientId !== undefined
          ? data.clientId?.trim() || null
          : row.clientId
      const nextIssuer =
        data.issuer !== undefined ? data.issuer?.trim() || null : row.issuer
      const nextHasSecret = Boolean(
        data.clientSecret?.trim() || row.clientSecretEnc,
      )

      if (oauth && nextEnabled) {
        if (
          !nextClientId ||
          !nextHasSecret ||
          (kind === 'oidc' && !nextIssuer)
        ) {
          throw new AppError(
            'validation_failed',
            '启用该登录方式前请填写完整的 Client ID / Secret 与 Issuer',
          )
        }
      }

      if (
        data.enabled === false &&
        row.enabled &&
        isLoginMethodUsable(row) &&
        (await countUsableLoginMethods()) <= 1
      ) {
        throw new AppError('conflict', '至少保留一种可用的登录方式', 409)
      }

      // issuer / clientId 单独处理：从 rest 里摘掉，避免非 OIDC 行被写入原始值
      const { id, clientSecret, issuer, clientId, ...rest } = data
      await db
        .update(authProvider)
        .set({
          ...rest,
          // 与创建路径一致：issuer 会被 Better Auth 请求，必须过 SSRF 校验（审计 M2）
          ...(kind === 'oidc' && issuer !== undefined
            ? { issuer: normalizeApiBaseUrl(issuer) ?? null }
            : {}),
          ...(oauth && clientId !== undefined
            ? { clientId: clientId?.trim() || null }
            : {}),
          ...(clientSecret
            ? { clientSecretEnc: encryptSecret(clientSecret) }
            : {}),
          updatedAt: new Date(),
          updatedBy: actor.id,
        })
        .where(eq(authProvider.id, id))

      await invalidateLoginMethodCaches()
      await audit(actor.id, 'login_method.update', 'auth_provider', id, {
        enabled: data.enabled,
      })
      return { id }
    }),
  )

export const adminDeleteLoginMethodFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const row = (
        await db
          .select()
          .from(authProvider)
          .where(eq(authProvider.id, data.id))
          .limit(1)
      ).at(0)
      if (!row) throw new AppError('not_found', '登录方式不存在', 404)

      if (
        row.enabled &&
        isLoginMethodUsable(row) &&
        (await countUsableLoginMethods()) <= 1
      ) {
        throw new AppError('conflict', '至少保留一种可用的登录方式', 409)
      }

      await db.delete(authProvider).where(eq(authProvider.id, data.id))
      await invalidateLoginMethodCaches()
      await audit(actor.id, 'login_method.delete', 'auth_provider', data.id, {
        providerId: row.providerId,
      })
      return { id: data.id }
    }),
  )

export const adminSetEmailVerificationFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ enabled: z.boolean() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()

      if (data.enabled && !(await canSendSystemMail())) {
        throw new AppError(
          'validation_failed',
          '请先在「服务商」配置可发信的已验证域名',
        )
      }

      await getSiteSettings()
      await db
        .update(siteSettings)
        .set({
          emailVerificationRequired: data.enabled,
          updatedAt: new Date(),
          updatedBy: actor.id,
        })
        .where(eq(siteSettings.id, 'default'))

      if (data.enabled) {
        // 规则见 exemptExistingUsersFromVerification；存量密码用户需补一次验证
        await exemptExistingUsersFromVerification()
      }

      // 权限开关：必须让其他实例尽快重载，否则未验证账号还能继续用 10 秒
      await bumpSiteSettingsVersion()
      await getSiteSettings(true)
      await invalidateLoginMethodCaches()
      await audit(
        actor.id,
        'login_method.email_verification',
        'site',
        'default',
        { enabled: data.enabled },
      )
      return { enabled: data.enabled }
    }),
  )

/**
 * 邮箱密码注册的域名白名单。
 *
 * 每次保存都整体重写列表（归一 + 去重后落库），避免增量接口出现
 * 「面板显示已删、库里还留着」的偏差。开启但没有可用域名会在服务端拒绝：
 * 让空配置只可能以「关闭」状态存在，注册钩子那里仍按 fail closed 兜底。
 */
const emailDomainWhitelistSchema = z.object({
  enabled: z.boolean(),
  domains: z.array(z.string().max(300)).max(MAX_REGISTRATION_DOMAINS),
})

export const adminSetEmailDomainWhitelistFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => emailDomainWhitelistSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const { domains, invalid } = parseEmailDomainList(data.domains)

      if (invalid.length > 0) {
        const preview = invalid.slice(0, 3).join('、')
        throw new AppError(
          'validation_failed',
          invalid.length > 3
            ? `${preview} 等 ${invalid.length} 个域名格式不正确，请填写 example.com 这样的域名`
            : `${preview} 格式不正确，请填写 example.com 这样的域名`,
        )
      }
      if (domains.length === 0 && data.enabled) {
        throw new AppError(
          'validation_failed',
          '启用白名单前请至少添加一个允许的邮箱域名',
        )
      }

      // 单行配置不存在时先建默认行，否则 update 静默不生效
      await getSiteSettings()
      await db
        .update(siteSettings)
        .set({
          emailDomainWhitelistEnabled: data.enabled,
          emailDomainWhitelistJson: serializeEmailDomains(domains),
          updatedAt: new Date(),
          updatedBy: actor.id,
        })
        .where(eq(siteSettings.id, 'default'))

      // 写后立刻回填缓存：注册钩子与登录页读取的都是这份配置
      await bumpSiteSettingsVersion()
      await getSiteSettings(true)
      invalidatePublicLoginConfig()
      await audit(
        actor.id,
        'login_method.email_domain_whitelist',
        'site',
        'default',
        { enabled: data.enabled, domains },
      )
      return { enabled: data.enabled, domains }
    }),
  )
