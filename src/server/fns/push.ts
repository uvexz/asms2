import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

import { getServerLocale } from '#/i18n/server'
import { normalizeLocale } from '#/i18n/config'
import {
  MAX_PUSH_CHANNELS_PER_USER,
  PUSH_TEST_LIMIT,
  PUSH_TEST_WINDOW_MS,
  isPushChannelId,
} from '#/lib/push-channels'
import { requireUser, requireVerifiedUser } from '#/server/auth/guards'
import { decryptSecret, encryptSecret, last4 } from '#/server/crypto/secret-box'
import { AppError, attempt } from '#/server/errors'
import {
  normalizePushChannelToken,
  parsePushChannelId,
} from '#/server/push/catalog'
import { renderPushTest } from '#/server/push/format'
import { sendPush } from '#/server/push/send'
import {
  countPushChannels,
  createPushChannel,
  deletePushChannel,
  getPushChannel,
  listPushChannels,
  recordPushOutcome,
  toPushChannelView,
  updatePushChannel,
} from '#/server/push/store'
import { checkRateLimit } from '#/server/security/rate-limit'
import { getSiteSettings } from '#/server/settings'

export const pushStatusFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      const user = await requireUser()
      const rows = await listPushChannels(user.id)
      return {
        maxChannels: MAX_PUSH_CHANNELS_PER_USER,
        channels: rows.map(toPushChannelView),
      }
    }),
)

const createInput = z.object({
  channel: z.string().min(1).max(40),
  token: z.string().trim().min(1).max(2048),
  label: z.string().max(40).optional(),
})

export const createPushChannelFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => createInput.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      const channel = parsePushChannelId(data.channel)
      const token = normalizePushChannelToken(channel, data.token)

      if ((await countPushChannels(user.id)) >= MAX_PUSH_CHANNELS_PER_USER) {
        throw new AppError(
          'conflict',
          `每个账号最多配置 ${MAX_PUSH_CHANNELS_PER_USER} 个推送通道`,
          409,
        )
      }

      const label = data.label?.trim() || null
      const row = await createPushChannel({
        userId: user.id,
        channel,
        tokenEnc: encryptSecret(token),
        tokenLast4: last4(token),
        label,
        locale: getServerLocale(),
      })
      return toPushChannelView(row)
    }),
  )

const updateInput = z.object({
  id: z.string().min(1).max(40),
  notifyEnabled: z.boolean().optional(),
  notifyScope: z.enum(['all', 'temp', 'permanent']).optional(),
  label: z.string().max(40).optional(),
})

export const updatePushChannelFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => updateInput.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireUser()
      const patch: {
        notifyEnabled?: boolean
        notifyScope?: 'all' | 'temp' | 'permanent'
        label?: string | null
      } = {}
      if (data.notifyEnabled !== undefined) {
        patch.notifyEnabled = data.notifyEnabled
      }
      if (data.notifyScope !== undefined) patch.notifyScope = data.notifyScope
      if (data.label !== undefined) patch.label = data.label.trim() || null

      const row = await updatePushChannel(user.id, data.id, patch)
      if (!row) throw new AppError('not_found', '推送通道不存在', 404)
      return toPushChannelView(row)
    }),
  )

export const deletePushChannelFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z.object({ id: z.string().min(1).max(40) }).parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireUser()
      const removed = await deletePushChannel(user.id, data.id)
      if (!removed) throw new AppError('not_found', '推送通道不存在', 404)
      return { id: data.id }
    }),
  )

export const testPushChannelFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z.object({ id: z.string().min(1).max(40) }).parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      const rate = checkRateLimit(
        `push-test:${user.id}`,
        PUSH_TEST_LIMIT,
        PUSH_TEST_WINDOW_MS,
      )
      if (!rate.allowed) {
        throw new AppError(
          'rate_limited',
          `测试推送过于频繁，请 ${rate.retryAfterSeconds} 秒后再试`,
          429,
        )
      }

      const row = await getPushChannel(user.id, data.id)
      if (!row) throw new AppError('not_found', '推送通道不存在', 404)
      if (!isPushChannelId(row.channel)) {
        throw new AppError('validation_failed', '不支持的推送方式')
      }

      let token: string
      try {
        token = decryptSecret(row.tokenEnc)
      } catch {
        throw new AppError(
          'validation_failed',
          'Token 解密失败，请删除后重新添加',
        )
      }

      const settings = await getSiteSettings()
      const rendered = renderPushTest({
        siteName: settings.siteName,
        timezone: settings.timezone,
        locale: normalizeLocale(row.locale ?? getServerLocale()),
        receivedAt: Date.now(),
      })
      const result = await sendPush(row.channel, token, rendered)
      await recordPushOutcome(row.id, result)
      if (!result.ok) {
        throw new AppError(
          'provider_error',
          `测试推送失败：${result.error}`,
          502,
        )
      }
      return { id: row.id }
    }),
  )
