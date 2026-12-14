import '#/server/env'

import { apiKey } from '@better-auth/api-key'
import { passkey } from '@better-auth/passkey'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from 'better-auth/api'
import { admin } from 'better-auth/plugins'
import { defaultAc } from 'better-auth/plugins/admin/access'
import { genericOAuth } from 'better-auth/plugins/generic-oauth'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { and, eq, sql } from 'drizzle-orm'

import { db } from '#/db/client'
import * as schema from '#/db/schema'
import {
  emailDomainWhitelistMessage,
  isEmailDomainAllowed,
} from '#/lib/email-domain'
import { emailIdentityConflictMessage } from '#/lib/email-identity'
import { recordUserActivity } from '#/server/activity'
import { decryptSecret } from '#/server/crypto/secret-box'
import { logError } from '#/server/errors'
import { getDefaultLevelId } from '#/server/levels'
import {
  getAuthConfigVersion,
  getRegistrationDomainPolicy,
  getSiteSettings,
} from '#/server/settings'

import { ipAddressOptions } from './client-ip'
import { findUserByEmailIdentity } from './email-identity'
import { sendPasswordResetEmail, sendVerificationEmail } from './mailer'
import { getServerLocale } from '#/i18n/server'
import { powCaptcha } from './pow'

export type AuthInstance = ReturnType<typeof betterAuth>

type ProviderRow = typeof schema.authProvider.$inferSelect

/**
 * admin 插件的角色权限面清零：`/api/auth/admin/*` 全部端点对任何角色都返回 403。
 *
 * 插件默认的 `adminAc` 权限集是 `create / list / set-role / ban / impersonate /
 * delete / set-password / set-email / set-phone / get / update`，逐条都会绕过项目自建
 * 的管理守卫（`src/server/fns/admin/*`）：
 *
 *   - `impersonate` 生成目标用户的真实 session，而 `guards.ts` 只读 `session.user`，
 *     管理员可借此读完任意用户的全部邮件正文；
 *   - `set-role` / `ban` 没有「不能降级/封禁自己」「至少保留一个未封禁管理员」保护，
 *     可把管理面永久锁死；
 *   - `set-password` / `set-email` / `delete` 不写 `audit_log`，`delete` 还依赖
 *     `ON DELETE CASCADE`（AGENTS.md 第 5 节明令不依赖）。
 *
 * 全仓库只有 `guards.ts` 调用过 `auth.api.*`（且只是 `getSession`），没有任何代码
 * 使用 `authClient.admin.*` 或 admin 插件端点，因此保留任何权限都只是纯攻击面。
 *
 * 插件本身必须保留，它的两个 databaseHook 是承重的：建用户默认 `role='user'`、
 * 封禁账号禁止新建会话。
 */
const NO_ADMIN_API_ROLE = defaultAc.newRole({ user: [], session: [] })

/** 导出仅供 `tests/unit/admin-plugin-permissions.test.ts` 断言权限面确实为零 */
export const NO_ADMIN_API_ROLES = {
  admin: NO_ADMIN_API_ROLE,
  user: NO_ADMIN_API_ROLE,
}

/** 引导管理员目标邮箱（小写归一）；未配置时返回 null */
export function bootstrapAdminEmail(): string | null {
  const target = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase()
  return target || null
}

/**
 * 是否为引导管理员候选账号。
 *
 * 该候选账号必须完成邮箱验证才能提权，因此验证邮件不能受站点
 * `emailVerificationRequired` 开关影响——否则默认配置（不要求验证）下
 * 验证邮件永远不发，全新安装无法产生第一个管理员。
 */
export function isBootstrapAdminCandidate(email: string): boolean {
  const target = bootstrapAdminEmail()
  return Boolean(target && email.trim().toLowerCase() === target)
}

async function loadAuthProviders(): Promise<ProviderRow[]> {
  return db.select().from(schema.authProvider)
}

/**
 * 站内还没有管理员时，把 BOOTSTRAP_ADMIN_EMAIL 对应的账号提权。
 *
 * 安全约束：
 *   - 只按邮箱精确匹配目标账号，绝不按「刚注册的这个人」提权；
 *   - 站点开启邮箱验证时，目标账号必须已验证，避免抢注同名邮箱冒领管理员；
 *   - 站点配置读取失败时不提权（fail closed），下次实例重建或账号更新时再试。
 */
export async function promoteBootstrapAdmin() {
  const target = bootstrapAdminEmail()
  if (!target) return

  const existing = await db
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(eq(schema.user.role, 'admin'))
    .limit(1)
  if (existing.length > 0) return

  const candidate = (
    await db
      .select({
        id: schema.user.id,
        emailVerified: schema.user.emailVerified,
      })
      .from(schema.user)
      .where(sql`lower(${schema.user.email}) = ${target}`)
      .limit(1)
  ).at(0)
  if (!candidate) return

  // 无论站点是否开启邮箱验证，引导管理员都必须先证明邮箱所有权。
  // 否则在默认（不验证）配置下，谁先注册这个地址谁就拿到 admin。
  if (!candidate.emailVerified) {
    logError(
      '[asms2] bootstrap admin skipped: email not verified',
      new Error('BOOTSTRAP_ADMIN_EMAIL candidate is not verified'),
    )
    return
  }

  await db
    .update(schema.user)
    .set({ role: 'admin' })
    .where(eq(schema.user.id, candidate.id))
}

/** before 钩子上下文类型；直接取 getSessionFromCtx 的入参类型，避免手写一份不完整的结构 */
type BeforeHookContext = Parameters<typeof getSessionFromCtx>[0]

/**
 * 注册邮箱域名白名单守卫。
 *
 * 挂在 better-auth 的全局 before 钩子上，按请求路径判定：只要目标是邮箱密码
 * 注册端点，就在创建用户之前校验后缀。页面上的预校验只是体验优化，这里是
 * 唯一判定点——直接调用 /sign-up/email 的脚本同样会被拒绝。
 *
 * 域名比较忽略大小写与首尾空格，且为精确匹配（example.com 不放行子域名）。
 */
async function assertSignUpEmailDomainAllowed(ctx: BeforeHookContext) {
  // 配置读取失败时不拦截：站点配置自身故障不该把所有注册入口锁死，
  // 与 registrationEnabled 读取失败时的策略保持一致。
  const policy = await getRegistrationDomainPolicy().catch(() => null)
  if (!policy?.enabled) return

  const body = ctx.body as { email?: unknown } | undefined
  const email = typeof body?.email === 'string' ? body.email : ''
  // 缺失或格式错误的邮箱交给下游校验，别用域名提示掩盖真正的原因
  if (!email.trim()) return
  if (isEmailDomainAllowed(email, policy.domains)) return

  throw new APIError('FORBIDDEN', {
    message: emailDomainWhitelistMessage(policy.domains),
  })
}

/** 单账号可同时保留的 API Key 数量；每个 Key 自带独立限流额度，不设上限等于可以倍增配额 */
export const MAX_API_KEYS_PER_USER = 10

/**
 * API Key 数量上限。
 *
 * 限流额度是按 Key 计的（`rate_limit_max` / `rate_limit_time_window` 存在 apikey 行上），
 * 且 Better Auth 已禁止客户端传这些 server-only 字段，所以单 Key 无法突破 120 次/分钟。
 * 但创建数量本身没有上限：建 N 个 Key 就得到 N 倍额度，可用于绕过发件/建箱的速率约束。
 * 这里在创建端点做服务端硬上限。
 */
async function assertApiKeyQuotaAvailable(ctx: BeforeHookContext) {
  // 未登录时交给下游返回 401，不要在这里抢先报错
  const session = await getSessionFromCtx(ctx, { disableCookieCache: true })
  if (!session) return

  const rows = await db
    .select({ id: schema.apikey.id })
    .from(schema.apikey)
    // 统计全部未撤销的 Key：只算「启用中」的话，创建满 10 个后停用再建
    // 就能无限扩张额度（每个 Key 自带独立限流）。
    .where(eq(schema.apikey.referenceId, session.user.id))
    .limit(MAX_API_KEYS_PER_USER)

  if (rows.length < MAX_API_KEYS_PER_USER) return

  throw new APIError('BAD_REQUEST', {
    message: `最多同时保留 ${MAX_API_KEYS_PER_USER} 个 API Key，请先吊销不再使用的密钥`,
  })
}

/**
 * 阻止通过 Better Auth 通用端点解绑邮箱密码账号。
 *
 * 自定义 `unlinkSsoAccountFn` 已禁止这件事，但 `/api/auth/unlink-account`
 * 是插件原样暴露的，只检查「不是最后一个账号」，不区分 credential。
 * 一旦解绑，`hasCredentialPassword()` 会认为账号没有密码，注销账号时
 * 就不再要求输入密码，等于绕过「会话被劫持也不能凭 cookie 删号」。
 */
async function assertCredentialUnlinkAllowed(ctx: BeforeHookContext) {
  const session = await getSessionFromCtx(ctx, { disableCookieCache: true })
  if (!session) return
  const body = ctx.body as { accountId?: unknown } | undefined
  const accountId =
    typeof body?.accountId === 'string' ? body.accountId : undefined
  if (!accountId) return

  const row = (
    await db
      .select({ providerId: schema.account.providerId })
      .from(schema.account)
      .where(
        and(
          eq(schema.account.id, accountId),
          eq(schema.account.userId, session.user.id),
        ),
      )
      .limit(1)
  ).at(0)
  if (row?.providerId === 'credential') {
    throw new APIError('FORBIDDEN', {
      message: '邮箱密码不能在这里解绑',
    })
  }
}

/**
 * 统计用户「当前真正可用」的登录方式。
 *
 * account 行可能在管理员停用某个登录方式后仍然存在，此时它不能再用来登录；
 * 只按 `account` 行数判断「还剩几种登录方式」会让用户把唯一可用的方式解绑掉。
 */
export async function countUsableLoginMethods(
  userId: string,
  options: { excludeAccountId?: string; excludePasskey?: boolean } = {},
): Promise<number> {
  const [accounts, providers, passkeys] = await Promise.all([
    db
      .select({ id: schema.account.id, providerId: schema.account.providerId })
      .from(schema.account)
      .where(eq(schema.account.userId, userId)),
    db
      .select({
        providerId: schema.authProvider.providerId,
        kind: schema.authProvider.kind,
        enabled: schema.authProvider.enabled,
      })
      .from(schema.authProvider),
    db
      .select({ id: schema.passkey.id })
      .from(schema.passkey)
      .where(eq(schema.passkey.userId, userId)),
  ])

  const enabledByProvider = new Map(
    providers
      .filter((row) => row.enabled)
      .map((row) => [row.providerId, row.kind]),
  )
  const emailEnabled = enabledByProvider.get('email') === 'email'
  const passkeyEnabled = enabledByProvider.get('passkey') === 'passkey'

  let total = 0
  for (const row of accounts) {
    if (options.excludeAccountId && row.id === options.excludeAccountId)
      continue
    if (row.providerId === 'credential') {
      if (emailEnabled) total += 1
      continue
    }
    if (enabledByProvider.has(row.providerId)) total += 1
  }
  if (passkeyEnabled && !options.excludePasskey) total += passkeys.length
  return total
}

/** 删除最后一个 Passkey 会让纯 Passkey 用户永久失去登录方式 */
async function assertPasskeyDeleteAllowed(ctx: BeforeHookContext) {
  const session = await getSessionFromCtx(ctx, { disableCookieCache: true })
  if (!session) return
  const remaining = await countUsableLoginMethods(session.user.id, {
    excludePasskey: true,
  })
  if (remaining < 1) {
    throw new APIError('FORBIDDEN', {
      message: '至少保留一种登录方式，请先绑定其他账号或设置密码',
    })
  }
}

/**
 * Better Auth 的 `hooks.before` 只接受单个中间件，因此按路径分发两个守卫。
 * 守卫本身是普通异步函数，不做中间件嵌套，避免 better-call 组合语义带来的不确定性。
 */
const beforeGuard = createAuthMiddleware(async (ctx) => {
  const path = ctx.path
  if (path.endsWith('/sign-up/email')) {
    await assertSignUpEmailDomainAllowed(ctx)
    return
  }
  if (path.endsWith('/api-key/create')) {
    await assertApiKeyQuotaAvailable(ctx)
    return
  }
  if (path.endsWith('/unlink-account')) {
    await assertCredentialUnlinkAllowed(ctx)
    return
  }
  if (path.endsWith('/passkey/delete-passkey')) {
    await assertPasskeyDeleteAllowed(ctx)
  }
})

async function buildAuth(): Promise<AuthInstance> {
  const [rows, settings] = await Promise.all([
    loadAuthProviders(),
    getSiteSettings(),
  ])
  const methods = new Map(rows.map((row) => [row.providerId, row]))
  const emailRow = methods.get('email')
  // 缺行 = 管理员删除了邮箱密码方式；默认行由迁移写入
  const emailEnabled = emailRow ? emailRow.enabled : false
  const passkeyEnabled = Boolean(methods.get('passkey')?.enabled)
  const socialProviders: Record<
    string,
    { clientId: string; clientSecret: string }
  > = {}
  const oauthConfigs: Record<string, unknown>[] = []
  // 管理员配置并启用的 IdP 即本站可信来源：既用于用户主动绑定，
  // 也允许登录时按「同邮箱 + 本地已验证」隐式合并到已有账号
  const trustedProviders: string[] = []

  for (const provider of rows) {
    if (!provider.enabled) continue
    if (!provider.clientId || !provider.clientSecretEnc) continue
    let clientSecret = ''
    try {
      clientSecret = decryptSecret(provider.clientSecretEnc)
    } catch {
      continue
    }

    if (provider.kind === 'google' || provider.kind === 'github') {
      // 内置品牌登录的 providerId 必须与品牌一致，避免回调路径漂移
      socialProviders[provider.kind] = {
        clientId: provider.clientId,
        clientSecret,
      }
      trustedProviders.push(provider.kind)
    } else if (provider.kind === 'oidc' && provider.issuer) {
      oauthConfigs.push({
        providerId: provider.providerId,
        clientId: provider.clientId,
        clientSecret,
        discoveryUrl: `${provider.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
        scopes: provider.scopes
          ? provider.scopes.split(/[\s,]+/).filter(Boolean)
          : ['openid', 'email', 'profile'],
        pkce: true,
      })
      trustedProviders.push(provider.providerId)
    }
  }

  const baseURL = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'
  const isDev = process.env.NODE_ENV === 'development'
  const plugins: unknown[] = [
    admin({ roles: NO_ADMIN_API_ROLES }),
    // 注册 / 密码登录 / 找回密码 / 重发验证邮件前校验工作量证明，开关在站点配置
    powCaptcha(),
    apiKey({
      enableMetadata: true,
      // 插件默认是「每 Key 每天 10 次」；限流参数属于 server-only 字段，客户端创建时不能传
      rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 120 },
    }),
  ]
  if (oauthConfigs.length > 0) {
    plugins.push(genericOAuth({ config: oauthConfigs as never }))
  }
  if (passkeyEnabled) {
    const url = new URL(baseURL)
    plugins.push(
      passkey({
        rpID: url.hostname,
        rpName: settings.siteName,
        origin: url.origin,
      }),
    )
  }
  // 必须放在最后：它要在响应阶段写 cookie
  plugins.push(tanstackStartCookies())

  const options = {
    baseURL,
    secret: process.env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    // localhost 只在开发态信任，生产只认 BETTER_AUTH_URL
    trustedOrigins: isDev ? [baseURL, 'http://localhost:3000'] : [baseURL],
    // 按 IP 限流（依赖反代透传 X-Forwarded-For）；计数存在 rate_limit 表，多实例共享、重启不清零
    rateLimit: {
      enabled: !isDev,
      storage: 'database' as const,
      modelName: 'rateLimit',
      window: 60,
      max: 100,
      customRules: {
        '/sign-up/email': { window: 3600, max: 5 },
        '/sign-in/email': { window: 60, max: 10 },
        '/request-password-reset': { window: 3600, max: 5 },
        '/send-verification-email': { window: 3600, max: 5 },
      },
    },
    emailAndPassword: {
      enabled: emailEnabled,
      minPasswordLength: 8,
      autoSignIn: true,
      requireEmailVerification: false,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      // 未启用邮箱密码登录时不注册发送器，重置接口会直接返回禁用
      sendResetPassword: emailEnabled
        ? async ({ user, url }: { user: { email: string }; url: string }) => {
            const current = await getSiteSettings()
            try {
              await sendPasswordResetEmail({
                siteName: current.siteName,
                to: user.email,
                url,
                locale: getServerLocale(),
              })
            } catch (error) {
              // 发信失败不能把账号是否存在暴露给请求方，只记录日志
              logError('[asms2] password reset email failed:', error)
            }
          }
        : undefined,
      /**
       * 密码重置是账号疑似泄露后的止损动作：只撤销 session 不够，
       * 被窃会话新增的 API Key / Passkey 仍然可以继续登录。这里一并撤销。
       * 已绑定的第三方账号不删（用户可能以 OAuth 为主登录方式），
       * 但会话已全部失效，重新登录需要再次走 IdP。
       */
      onPasswordReset: async ({ user }: { user: { id: string } }) => {
        await db.batch([
          db
            .delete(schema.apikey)
            .where(eq(schema.apikey.referenceId, user.id)),
          db.delete(schema.passkey).where(eq(schema.passkey.userId, user.id)),
        ])
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      // 关掉验证链接自动建会话：否则攻击者可把自己的验证链接发给受害者，
      // 受害者点开就被登录进攻击者账号（登录 CSRF / 会话混淆）。
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({
        user,
        url,
      }: {
        user: { email: string }
        url: string
      }) => {
        const current = await getSiteSettings()
        // 开关在请求时读取：管理员关闭后无需重建实例也会停止发信。
        // 引导管理员是唯一例外：它必须验证后才能提权，而默认配置不要求验证，
        // 这里若一起跳过，全新安装就永远拿不到第一个管理员。
        if (
          !current.emailVerificationRequired &&
          !isBootstrapAdminCandidate(user.email)
        ) {
          return
        }
        try {
          await sendVerificationEmail({
            siteName: current.siteName,
            to: user.email,
            url,
            locale: getServerLocale(),
          })
        } catch (error) {
          // 发信失败不能阻断注册；用户可以稍后在验证页重新发送
          logError('[asms2] verification email failed:', error)
        }
      },
      afterEmailVerification: async () => {
        // 不依赖 user.update 的 databaseHook 是否被内部适配器触发：
        // 验证完成后直接尝试提权，失败不影响验证本身。
        await promoteBootstrapAdmin().catch(() => undefined)
      },
    },
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        trustedProviders,
        // 允许绑定邮箱与本站不同的账号（常见于个人 GitHub）：
        // 绑定动作本身要求「已登录 + 完成目标平台授权」，风险可控
        allowDifferentEmails: true,
        // 解绑最后一个账号会把人锁在门外，业务层已拦，这里保持兜底
        allowUnlinkingAll: false,
        // 绑定时不覆盖本地昵称/头像，避免身份信息被 IdP 改写
        updateUserInfoOnLink: false,
      },
    },
    user: {
      additionalFields: {
        mailboxLimit: {
          type: 'number' as const,
          required: false,
          input: false,
        },
        sendLimit: { type: 'number' as const, required: false, input: false },
        levelId: {
          type: 'string' as const,
          required: false,
          input: false,
          // 引用 user_level.id；Better Auth 不管外键，这里只为让 session 带出该字段
        },
      },
    },
    socialProviders,
    // 注册域名白名单与 API Key 数量上限在端点层拦截，早于用户写入数据库
    hooks: {
      before: beforeGuard,
    },
    // 客户端 IP 解析：必须配置 TRUSTED_PROXIES，否则多值 X-Forwarded-For（CDN 常态）
    // 会让限流退化成全站共享桶。详见 ./client-ip.ts 与 docs/deployment.md。
    advanced: {
      ipAddress: ipAddressOptions(),
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      // 新增 Passkey / 解绑账号等敏感端点要求会话足够新鲜。设备列表与
      // 会话撤销改走项目自建的 server fn（按 userId 直查 session 表），
      // 因此不再需要为了让设备列表可用而关闭全局新鲜度校验。
      freshAge: 60 * 60 * 24,
      // 不做 cookie 级会话缓存:封禁/降权/密码重置必须立即生效。
      // 面板服务端函数每次都走 DB 校验,不用缓存换安全窗口。
      cookieCache: { enabled: false },
    },
    databaseHooks: {
      // 登录历史：session 行会在退出/强制下线时删除，单独留一条活动日志，
      // 管理员才能在用户详情里回溯「谁在什么时候从哪里登录过」。
      session: {
        create: {
          after: async (session: {
            userId: string
            ipAddress?: string | null
            userAgent?: string | null
            createdAt?: Date
          }) => {
            await recordUserActivity(session.userId, 'auth.sign_in', null, {
              ip: session.ipAddress ?? undefined,
              userAgent: session.userAgent ?? undefined,
              createdAt: session.createdAt,
            })
          },
        },
      },
      // API Key 的创建/吊销走 Better Auth 端点，只能从这里抓事件；
      // 只记名称与 id，绝不落 Key 明文。
      apikey: {
        create: {
          after: async (key: {
            id?: string
            referenceId?: string
            name?: string | null
          }) => {
            if (!key.referenceId) return
            await recordUserActivity(key.referenceId, 'apikey.create', {
              keyId: key.id ?? null,
              name: key.name ?? null,
            })
          },
        },
        delete: {
          after: async (key: {
            id?: string
            referenceId?: string
            name?: string | null
          }) => {
            if (!key.referenceId) return
            await recordUserActivity(key.referenceId, 'apikey.revoke', {
              keyId: key.id ?? null,
              name: key.name ?? null,
            })
          },
        },
      },
      user: {
        create: {
          before: async (newUser: { email?: string }) => {
            const current = await getSiteSettings().catch(() => null)
            if (current && !current.registrationEnabled) {
              throw new APIError('FORBIDDEN', {
                message: '当前站点已关闭注册，请联系管理员',
              })
            }
            // 别名地址去重：邮箱里的「.」与「+」后缀不改变收件人，
            // user.name+tag@x.com 与 username@x.com 视为同一个邮箱。
            // Better Auth 只对地址字符串做唯一约束，这一层必须自己拦，
            // 否则同一主体可以无限注册账号。挂在 user.create 而不是
            // /sign-up/email 上，是为了让第三方登录首次建号也走同一口径。
            if (newUser.email) {
              const owner = await findUserByEmailIdentity(newUser.email)
              if (owner) {
                throw new APIError('UNPROCESSABLE_ENTITY', {
                  message: emailIdentityConflictMessage(),
                })
              }
            }
            // 注入注册默认等级；读取失败不阻断注册，用户回落站点兜底。
            const defaultLevelId = await getDefaultLevelId().catch(() => null)
            return {
              data: {
                ...newUser,
                ...(defaultLevelId ? { levelId: defaultLevelId } : {}),
              },
            }
          },
          after: async () => {
            try {
              await promoteBootstrapAdmin()
            } catch {
              // 提权失败不影响注册主流程
            }
          },
        },
        update: {
          // 开启邮箱验证时，管理员账号要等验证完成才会被提权
          after: async (updated: { emailVerified?: boolean | null }) => {
            if (!updated.emailVerified) return
            try {
              await promoteBootstrapAdmin()
            } catch {
              // 同上
            }
          },
        },
      },
    },
    plugins,
  }

  return betterAuth(options as never) as unknown as AuthInstance
}

let cache: { version: string; instance: AuthInstance } | null = null
let lastCheckedAt = 0
let resolving: Promise<AuthInstance> | null = null
let epoch = 0
const VERSION_TTL = 30_000

async function resolveAuth(taskEpoch: number): Promise<AuthInstance> {
  const version = await getAuthConfigVersion()
  if (taskEpoch !== epoch) {
    return getAuth()
  }
  // TTL 到期后无条件重建：版本号只是跨实例变更信号，漏 bump 时
  // 不能把旧的登录方式配置（含已停用的 OAuth）无限期留在内存里。
  const instance = await buildAuth()
  if (taskEpoch !== epoch) {
    return getAuth()
  }
  cache = { version, instance }
  lastCheckedAt = Date.now()
  await promoteBootstrapAdmin().catch(() => undefined)
  return instance
}

export async function getAuth(): Promise<AuthInstance> {
  const now = Date.now()
  if (cache && now - lastCheckedAt < VERSION_TTL) return cache.instance
  if (resolving) return resolving

  const taskEpoch = epoch
  const task = resolveAuth(taskEpoch)
  resolving = task
  try {
    return await task
  } finally {
    if (resolving === task) resolving = null
  }
}

export function invalidateAuthCache() {
  epoch += 1
  lastCheckedAt = 0
  cache = null
  resolving = null
}
