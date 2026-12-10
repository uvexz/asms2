import { createServerFn } from '@tanstack/react-start'
import { desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db/client'
import { domain, providerConfig, webhookEndpoint } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { invalidatePublicLoginConfig } from '#/server/auth/public-providers'
import { encryptSecret, last4 } from '#/server/crypto/secret-box'
import { AppError, attempt } from '#/server/errors'
import { normalizeApiBaseUrl } from '#/server/mail/provider-url'
import { getProvider } from '#/server/providers'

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
    'custom',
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
      if (!data.apiKey)
        throw new AppError('validation_failed', '请填写 API Key')

      const id = idPart()
      const insertProvider = db.insert(providerConfig).values({
        id,
        kind: data.kind,
        label: data.label,
        apiKeyEnc: encryptSecret(data.apiKey),
        apiKeyLast4: last4(data.apiKey),
        apiBaseUrl: normalizeApiBaseUrl(data.apiBaseUrl) ?? null,
        externalAccountId: data.accountId?.trim() || null,
        capabilitiesJson: JSON.stringify(getProvider(data.kind).capabilities),
        isDefaultForSend: data.isDefaultForSend ?? false,
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: actor.id,
      })
      if (data.isDefaultForSend) {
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
          .select({ apiBaseUrl: providerConfig.apiBaseUrl })
          .from(providerConfig)
          .where(eq(providerConfig.id, id))
          .limit(1)
      ).at(0)
      if (!current) throw new AppError('not_found', '服务商不存在', 404)

      const apiBaseUrl = normalizeApiBaseUrl(rawBaseUrl)
      const currentBaseUrl =
        current.apiBaseUrl?.trim().replace(/\/+$/, '') || null
      // 只改地址、沿用旧 Key 会把已保存的 Key 发往新地址，等于变相回显明文
      // （编辑表单每次都会带上地址，未改动时不应要求重填 Key）
      if (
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
