import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db/client'
import { domain, providerConfig, webhookEndpoint } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { invalidatePublicLoginConfig } from '#/server/auth/public-providers'
import { decryptSecret, encryptSecret, last4 } from '#/server/crypto/secret-box'
import { AppError, attempt } from '#/server/errors'
import { isValidMailHostname } from '#/server/mail/address'
import { normalizeApiBaseUrl } from '#/server/mail/provider-url'
import { getProviderById } from '#/server/mail/provider-config'
import { getProvider, ProviderError } from '#/server/providers'
import { pushVpsConfig } from '#/server/providers/vps'
import {
  buildCloudflareWorkerCode,
  CLOUDFLARE_WORKER_MAX_RAW_BYTES,
  CLOUDFLARE_WORKER_SECRET_ENV,
} from '#/server/providers/cloudflare-worker'
import { getSiteSettings } from '#/server/settings'

import { idPart, audit } from './shared'

export const adminListProvidersFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      await requireAdmin()
      const rows = await db
        .select()
        .from(providerConfig)
        .orderBy(desc(providerConfig.createdAt))
      // 显式白名单，而不是 `{ ...row, apiKeyEnc: undefined }` —— 后者是 fail-open：
      // 将来给 provider_config 加任何带密钥的列都会自动出现在响应里。
      // 密钥只回末四位，密文与历史能力快照一律不出服务端。
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        label: row.label,
        apiKeyLast4: row.apiKeyLast4,
        apiBaseUrl: row.apiBaseUrl,
        externalAccountId: row.externalAccountId,
        isDefaultForSend: row.isDefaultForSend,
        status: row.status,
        lastCheckedAt: row.lastCheckedAt,
        lastError: row.lastError,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        // 能力以适配器为准，capabilitiesJson 仅作为历史快照保留
        capabilities: getProvider(row.kind).capabilities,
        requiresApiKey: getProvider(row.kind).requiresApiKey !== false,
      }))
    }),
)

const providerSchema = z.object({
  kind: z.enum([
    'resend',
    'unitpost',
    'ahasend',
    'groundmail',
    'mailtrap',
    'plunk',
    'reloop',
    'cloudflare',
    'custom',
    'vps',
  ]),
  label: z.string().min(1).max(60),
  apiKey: z.string().min(8).optional(),
  apiBaseUrl: z.string().max(300).nullable().optional(),
  /** AhaSend 的账号 UUID；其它服务商留空 */
  accountId: z.string().max(100).nullable().optional(),
  isDefaultForSend: z.boolean().optional(),
})

export const adminCreateProviderFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => providerSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const provider = getProvider(data.kind)
      const apiKey = data.apiKey?.trim()
      if (provider.requiresApiKey !== false && !apiKey)
        throw new AppError('validation_failed', '请填写 API Key')

      const id = idPart()
      const defaultForSend = provider.capabilities.send
        ? (data.isDefaultForSend ?? false)
        : false
      const insertProvider = db.insert(providerConfig).values({
        id,
        kind: data.kind,
        label: data.label,
        apiKeyEnc: encryptSecret(apiKey ?? ''),
        apiKeyLast4: apiKey ? last4(apiKey) : null,
        apiBaseUrl: normalizeApiBaseUrl(data.apiBaseUrl) ?? null,
        externalAccountId: data.accountId?.trim() || null,
        capabilitiesJson: JSON.stringify(provider.capabilities),
        isDefaultForSend: defaultForSend,
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: actor.id,
      })
      if (defaultForSend) {
        // 清默认 + 插入必须同批,否则插入失败会把现有默认服务商清空。
        await db.batch([
          db.update(providerConfig).set({ isDefaultForSend: false }),
          insertProvider,
        ] as never)
      } else {
        await insertProvider
      }
      invalidatePublicLoginConfig()
      await audit(actor.id, 'provider.create', 'provider', id, {
        kind: data.kind,
        label: data.label,
      })
      return { id }
    }),
  )

export const adminUpdateProviderFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        id: z.string(),
        label: z.string().min(1).max(60).optional(),
        apiKey: z.string().min(8).optional(),
        apiBaseUrl: z.string().max(300).nullable().optional(),
        accountId: z.string().max(100).nullable().optional(),
        status: z.enum(['active', 'invalid', 'disabled']).optional(),
        isDefaultForSend: z.boolean().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const { id, apiKey, accountId, apiBaseUrl: rawBaseUrl, ...rest } = data
      const current = (
        await db
          .select({
            kind: providerConfig.kind,
            apiBaseUrl: providerConfig.apiBaseUrl,
          })
          .from(providerConfig)
          .where(eq(providerConfig.id, id))
          .limit(1)
      ).at(0)
      if (!current) throw new AppError('not_found', '服务商不存在', 404)
      const provider = getProvider(current.kind)
      if (rest.isDefaultForSend && !provider.capabilities.send) {
        throw new AppError(
          'validation_failed',
          '该服务商现阶段不支持发信，不能设为默认发件服务商',
        )
      }

      const apiBaseUrl = normalizeApiBaseUrl(rawBaseUrl)
      const currentBaseUrl =
        current.apiBaseUrl?.trim().replace(/\/+$/, '') || null
      // 只改地址、沿用旧 Key 会把已保存的 Key 发往新地址，等于变相回显明文
      // （编辑表单每次都会带上地址，未改动时不应要求重填 Key）
      if (
        provider.requiresApiKey !== false &&
        apiBaseUrl !== undefined &&
        apiBaseUrl?.toLowerCase() !== currentBaseUrl?.toLowerCase() &&
        !apiKey
      ) {
        throw new AppError(
          'validation_failed',
          '修改 API 基地址时请同时重新填写 API Key',
        )
      }

      const updateProvider = db
        .update(providerConfig)
        .set({
          ...rest,
          ...(apiBaseUrl !== undefined ? { apiBaseUrl } : {}),
          ...(accountId !== undefined
            ? { externalAccountId: accountId?.trim() || null }
            : {}),
          ...(apiKey
            ? { apiKeyEnc: encryptSecret(apiKey), apiKeyLast4: last4(apiKey) }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(providerConfig.id, id))
      if (rest.isDefaultForSend) {
        await db.batch([
          db.update(providerConfig).set({ isDefaultForSend: false }),
          updateProvider,
        ] as never)
      } else {
        await updateProvider
      }
      invalidatePublicLoginConfig()
      await audit(actor.id, 'provider.update', 'provider', id, {
        apiBaseUrlChanged: apiBaseUrl !== undefined,
        apiKeyChanged: Boolean(apiKey),
      })
      return { id }
    }),
  )

const cloudflareWorkerCodeSchema = z.object({
  providerConfigId: z.string(),
  endpointId: z.string(),
})

/**
 * 为 Cloudflare Email Routing 生成 Worker 部署代码。
 *
 * 只返回代码与回调地址：签名密钥由管理员在 Cloudflare 侧配置成
 * ASMS_WEBHOOK_SECRET，服务端永不回显明文密钥。
 */
export const adminGenerateCloudflareWorkerFn = createServerFn({
  method: 'POST',
})
  .validator((data: unknown) => cloudflareWorkerCodeSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      await requireAdmin()
      const resolved = await getProviderById(data.providerConfigId)
      if (resolved.provider.kind !== 'cloudflare') {
        throw new AppError(
          'validation_failed',
          '仅 Cloudflare Email Routing 支持生成 Worker 代码',
          400,
        )
      }

      const endpoint = (
        await db
          .select({
            id: webhookEndpoint.id,
            label: webhookEndpoint.label,
            enabled: webhookEndpoint.enabled,
          })
          .from(webhookEndpoint)
          .where(
            and(
              eq(webhookEndpoint.id, data.endpointId),
              eq(webhookEndpoint.providerConfigId, data.providerConfigId),
            ),
          )
          .limit(1)
      ).at(0)
      if (!endpoint) {
        throw new AppError('not_found', 'Webhook 端点不存在', 404)
      }

      const settings = await getSiteSettings()
      const base = (settings.siteUrl ?? process.env.BETTER_AUTH_URL ?? '')
        .trim()
        .replace(/\/+$/, '')
      if (!base) {
        throw new AppError(
          'validation_failed',
          '请先在「站点信息」中配置站点 URL，再生成 Worker 代码',
          400,
        )
      }
      let origin: URL
      try {
        origin = new URL(base)
      } catch {
        throw new AppError('validation_failed', '站点 URL 不是合法的地址', 400)
      }
      if (origin.protocol !== 'https:' && origin.protocol !== 'http:') {
        throw new AppError(
          'validation_failed',
          '站点 URL 必须使用 http 或 https',
          400,
        )
      }

      const webhookUrl = `${base}/api/webhooks/${resolved.config.kind}/${endpoint.id}`
      return {
        endpointId: endpoint.id,
        endpointLabel: endpoint.label,
        endpointEnabled: endpoint.enabled,
        webhookUrl,
        secretEnv: CLOUDFLARE_WORKER_SECRET_ENV,
        maxRawBytes: CLOUDFLARE_WORKER_MAX_RAW_BYTES,
        code: buildCloudflareWorkerCode(webhookUrl),
      }
    }),
  )

export const adminDeleteProviderFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const used = await db
        .select({ count: sql<number>`count(*)` })
        .from(domain)
        .where(eq(domain.providerConfigId, data.id))
      if (Number(used[0]?.count ?? 0) > 0) {
        throw new AppError('conflict', '仍有域名绑定该服务商，不能删除', 409)
      }
      // 不依赖外键级联：libSQL 连接池/远程库不保证 foreign_keys 开启。
      await db.batch([
        db
          .delete(webhookEndpoint)
          .where(eq(webhookEndpoint.providerConfigId, data.id)),
        db.delete(providerConfig).where(eq(providerConfig.id, data.id)),
      ])
      invalidatePublicLoginConfig()
      await audit(actor.id, 'provider.delete', 'provider', data.id)
      return { id: data.id }
    }),
  )

const syncVpsSchema = z.object({
  providerConfigId: z.string(),
  endpointId: z.string(),
  publicHostname: z
    .string()
    .min(3)
    .max(253)
    .transform((value) => value.trim().toLowerCase().replace(/\.$/, ''))
    .refine(
      isValidMailHostname,
      'VPS 主机名必须是合法 FQDN（如 mail.example.com）',
    ),
})

/**
 * 把 Webhook 回调地址、端点签名密钥、VPS 主机名与域名白名单推送到 Go Agent。
 *
 * 签名密钥在服务端解密后直接经 HTTPS 推给 Agent，接口不向前端回显密钥；
 * publicHostname 复用 externalAccountId 字段持久化，供后续生成 MX 记录。
 */
export const adminSyncVpsProviderFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => syncVpsSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const resolved = await getProviderById(data.providerConfigId)
      if (resolved.provider.kind !== 'vps') {
        throw new AppError(
          'validation_failed',
          '仅 VPS 自建（Go Agent）服务商支持此操作',
          400,
        )
      }

      const endpoint = (
        await db
          .select()
          .from(webhookEndpoint)
          .where(
            and(
              eq(webhookEndpoint.id, data.endpointId),
              eq(webhookEndpoint.providerConfigId, data.providerConfigId),
            ),
          )
          .limit(1)
      ).at(0)
      if (!endpoint) {
        throw new AppError('not_found', 'Webhook 端点不存在', 404)
      }
      if (!endpoint.enabled) {
        throw new AppError(
          'validation_failed',
          '该 Webhook 端点已停用，请先启用',
          400,
        )
      }

      const webhookSecret = decryptSecret(endpoint.signingSecretEnc)
      if (!webhookSecret) {
        throw new AppError(
          'validation_failed',
          '端点签名密钥为空，请重新设置',
          400,
        )
      }

      const settings = await getSiteSettings()
      const siteBase = (settings.siteUrl ?? process.env.BETTER_AUTH_URL ?? '')
        .trim()
        .replace(/\/+$/, '')
      let siteUrl: URL | null = null
      try {
        siteUrl = siteBase ? new URL(siteBase) : null
      } catch {
        siteUrl = null
      }
      const siteHost = siteUrl?.hostname.toLowerCase() ?? ''
      const siteIsLoopback =
        siteHost === 'localhost' ||
        siteHost === '127.0.0.1' ||
        siteHost === '::1'
      if (
        !siteUrl ||
        (siteUrl.protocol !== 'https:' &&
          !(siteUrl.protocol === 'http:' && siteIsLoopback)) ||
        siteUrl.username ||
        siteUrl.password
      ) {
        throw new AppError(
          'validation_failed',
          '请先在「站点信息」中配置合法的 HTTPS 站点 URL（本机回环调试允许 http），再同步 VPS 配置',
          400,
        )
      }

      const domainRows = await db
        .select({ hostname: domain.hostname, status: domain.status })
        .from(domain)
        .where(eq(domain.providerConfigId, data.providerConfigId))
      const domains = Array.from(
        new Set(
          domainRows
            .filter((row) => row.status !== 'disabled')
            .map((row) => row.hostname),
        ),
      )

      const webhookUrl = `${siteBase}/api/webhooks/vps/${endpoint.id}`
      try {
        await pushVpsConfig(resolved.runtime, {
          version: 1,
          webhookUrl,
          webhookSecret,
          publicHostname: data.publicHostname,
          domains,
        })
      } catch (error) {
        if (error instanceof ProviderError) {
          throw new AppError('provider_error', error.message, 502)
        }
        throw error
      }

      await db
        .update(providerConfig)
        .set({
          externalAccountId: data.publicHostname,
          lastCheckedAt: new Date(),
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(providerConfig.id, data.providerConfigId))

      await audit(
        actor.id,
        'provider.sync_vps',
        'provider',
        data.providerConfigId,
        {
          endpointId: endpoint.id,
          publicHostname: data.publicHostname,
          domainCount: domains.length,
        },
      )

      return {
        webhookUrl,
        publicHostname: data.publicHostname,
        domainCount: domains.length,
      }
    }),
  )
