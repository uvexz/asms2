import { createServerFn } from '@tanstack/react-start'
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db/client'
import { providerConfig, webhookEndpoint } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { encryptSecret } from '#/server/crypto/secret-box'
import { AppError, attempt } from '#/server/errors'
import { getProviderById } from '#/server/mail/provider-config'

import { idPart, audit } from './shared'

export const adminListWebhooksFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      await requireAdmin()
      const rows = await db
        .select({
          endpoint: webhookEndpoint,
          providerLabel: providerConfig.label,
          providerKind: providerConfig.kind,
        })
        .from(webhookEndpoint)
        .leftJoin(
          providerConfig,
          eq(providerConfig.id, webhookEndpoint.providerConfigId),
        )
        .orderBy(desc(webhookEndpoint.createdAt))
      return rows.map((row) => ({
        id: row.endpoint.id,
        providerConfigId: row.endpoint.providerConfigId,
        label: row.endpoint.label,
        enabled: row.endpoint.enabled,
        lastEventAt: row.endpoint.lastEventAt,
        eventCount: row.endpoint.eventCount,
        providerLabel: row.providerLabel ?? '',
        providerKind: row.providerKind ?? 'resend',
        hasSecret: Boolean(row.endpoint.signingSecretEnc),
      }))
    }),
)

/**
 * 预生成 Webhook 端点 ID，不写库。
 *
 * 服务商控制台要求先填回调地址、再生成签名密钥，而本系统创建端点又依赖该密钥；
 * 前端在弹窗打开时调用这里拿到专属地址，管理员先在服务商侧建好 Webhook，
 * 保存时再把同一个 ID 传给 adminCreateWebhookFn 落库。关闭弹窗即作废。
 */
export const adminReserveWebhookIdFn = createServerFn({
  method: 'POST',
}).handler(async () =>
  attempt(async () => {
    await requireAdmin()
    return { id: idPart() }
  }),
)

export const adminCreateWebhookFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        /** 弹窗打开时预生成的 ID；不传则回退为服务端现场生成 */
        id: z
          .string()
          .regex(/^[A-Za-z0-9_-]{8,64}$/, '回调标识格式不正确')
          .optional(),
        providerConfigId: z.string(),
        label: z.string().min(1).max(60),
        signingSecret: z.string().min(8),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const resolved = await getProviderById(data.providerConfigId)
      if (!resolved.provider.capabilities.webhook) {
        throw new AppError(
          'not_implemented',
          `${resolved.config.label} 尚未支持 Webhook`,
          501,
        )
      }
      let id = idPart()
      if (data.id) {
        const existing = await db
          .select({ id: webhookEndpoint.id })
          .from(webhookEndpoint)
          .where(eq(webhookEndpoint.id, data.id))
        if (existing.length > 0) {
          throw new AppError(
            'conflict',
            '该回调地址已被占用，请关闭后重新打开新建窗口',
            409,
          )
        }
        id = data.id
      }
      await db.insert(webhookEndpoint).values({
        id,
        providerConfigId: data.providerConfigId,
        label: data.label,
        signingSecretEnc: encryptSecret(data.signingSecret),
        enabled: true,
        createdAt: new Date(),
      })
      await audit(actor.id, 'webhook.create', 'webhook', id)
      return { id }
    }),
  )

export const adminUpdateWebhookFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        id: z.string(),
        label: z.string().min(1).max(60).optional(),
        enabled: z.boolean().optional(),
        signingSecret: z.string().min(8).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const { id, signingSecret, ...rest } = data
      const values: {
        label?: string
        enabled?: boolean
        signingSecretEnc?: string
      } = {}
      if (rest.label !== undefined) values.label = rest.label
      if (rest.enabled !== undefined) values.enabled = rest.enabled
      if (signingSecret) values.signingSecretEnc = encryptSecret(signingSecret)
      if (Object.keys(values).length === 0) return { id }
      const updated = await db
        .update(webhookEndpoint)
        .set(values)
        .where(eq(webhookEndpoint.id, id))
        .returning({ id: webhookEndpoint.id })
      if (updated.length === 0) {
        throw new AppError('not_found', 'Webhook 端点不存在', 404)
      }
      await audit(actor.id, 'webhook.update', 'webhook', id, {
        enabled: rest.enabled,
      })
      return { id }
    }),
  )

export const adminDeleteWebhookFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      await db.delete(webhookEndpoint).where(eq(webhookEndpoint.id, data.id))
      await audit(actor.id, 'webhook.delete', 'webhook', data.id)
      return { id: data.id }
    }),
  )
