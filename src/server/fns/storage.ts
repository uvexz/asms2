import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

import { db } from '#/db/client'
import { storageConfig } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { encryptSecret, last4 } from '#/server/crypto/secret-box'
import { AppError, attempt } from '#/server/errors'
import { normalizeApiBaseUrl } from '#/server/mail/provider-url'
import {
  getStorageRow,
  invalidateStorageCache,
  toS3Settings,
} from '#/server/storage/config'
import { probeStorage } from '#/server/storage/s3'

function view(row: Awaited<ReturnType<typeof getStorageRow>>) {
  return {
    enabled: row?.enabled ?? false,
    endpoint: row?.endpoint ?? '',
    region: row?.region ?? 'auto',
    bucket: row?.bucket ?? '',
    accessKeyId: row?.accessKeyId ?? '',
    secretLast4: row?.secretAccessKeyLast4 ?? null,
    forcePathStyle: row?.forcePathStyle ?? true,
    keyPrefix: row?.keyPrefix ?? 'attachments/',
    maxAttachmentMb: Math.round(
      (row?.maxAttachmentBytes ?? 25 * 1024 * 1024) / 1024 / 1024,
    ),
  }
}

export const adminGetStorageFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      await requireAdmin()
      return view(await getStorageRow(true))
    }),
)

const endpointSchema = z.string().trim().min(1).max(300)

const saveSchema = z.object({
  enabled: z.boolean(),
  endpoint: endpointSchema,
  region: z.string().trim().min(1).max(60),
  bucket: z
    .string()
    .trim()
    .min(3)
    .max(63)
    .regex(/^[a-z0-9][a-z0-9.-]+$/, 'Bucket 名称不合法'),
  accessKeyId: z.string().trim().min(1).max(200),
  /** 留空表示沿用已保存的 Secret */
  secretAccessKey: z.string().max(400).optional(),
  forcePathStyle: z.boolean(),
  keyPrefix: z
    .string()
    .trim()
    .max(100)
    .regex(/^[\w\-./]*$/, '前缀只能包含字母数字和 -_./'),
  maxAttachmentMb: z.number().int().min(1).max(100),
})

export const adminSaveStorageFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => saveSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      // Endpoint 会被 probeStorage 真实 PUT / GET / DELETE，也能被附件下载用来发请求，
      // 与服务商 apiBaseUrl、OIDC issuer 同属「管理员可填、但会被服务端请求的地址」，
      // 因此复用同一套 SSRF 校验（https + 拒绝本机/内网），避免两处策略不一致。
      // 放在 requireAdmin 之后：未登录的调用方先吃 401，不该拿到字段级报错。
      const endpoint = normalizeApiBaseUrl(data.endpoint)
      if (!endpoint) {
        throw new AppError('validation_failed', '请填写 Endpoint')
      }

      const current = await getStorageRow(true)
      const prefix = data.keyPrefix.replace(/^\/+/, '')
      const keyPrefix = prefix && !prefix.endsWith('/') ? `${prefix}/` : prefix
      const secret = data.secretAccessKey?.trim() || ''
      // 改了 Endpoint 必须重填 Secret，防止把旧密钥发到新地址
      if (!secret && current?.endpoint && current.endpoint !== endpoint) {
        throw new AppError(
          'validation_failed',
          '修改 Endpoint 时请重新填写 Secret Access Key',
        )
      }
      if (!secret && !current?.secretAccessKeyEnc) {
        throw new AppError('validation_failed', '请填写 Secret Access Key')
      }

      const values = {
        id: 'default',
        enabled: data.enabled,
        endpoint,
        region: data.region,
        bucket: data.bucket,
        accessKeyId: data.accessKeyId,
        forcePathStyle: data.forcePathStyle,
        keyPrefix,
        maxAttachmentBytes: data.maxAttachmentMb * 1024 * 1024,
        ...(secret
          ? {
              secretAccessKeyEnc: encryptSecret(secret),
              secretAccessKeyLast4: last4(secret),
            }
          : {}),
        updatedAt: new Date(),
        updatedBy: actor.id,
      }

      // 开启前先真实读写一次，配置错了就不让开
      if (data.enabled) {
        const settings = toS3Settings({
          ...(current ?? {}),
          ...values,
        } as never)
        if (!settings) throw new AppError('validation_failed', '存储配置不完整')
        try {
          await probeStorage(settings, keyPrefix)
        } catch (error) {
          throw new AppError(
            'validation_failed',
            `存储连通性测试失败：${error instanceof Error ? error.message : '未知错误'}`,
          )
        }
      }

      await db
        .insert(storageConfig)
        .values(values)
        .onConflictDoUpdate({ target: storageConfig.id, set: values })
      invalidateStorageCache()
      return view(await getStorageRow(true))
    }),
  )

export const adminTestStorageFn = createServerFn({ method: 'POST' }).handler(
  async () =>
    attempt(async () => {
      await requireAdmin()
      const row = await getStorageRow(true)
      const settings = row ? toS3Settings(row) : null
      if (!row || !settings)
        throw new AppError('validation_failed', '请先保存完整的存储配置')
      // 存量行可能是在加校验之前写进去的，这里再拦一次，别让旧配置继续当内网探测枪
      normalizeApiBaseUrl(row.endpoint)
      try {
        return await probeStorage(settings, row.keyPrefix)
      } catch (error) {
        throw new AppError(
          'validation_failed',
          `测试失败：${error instanceof Error ? error.message : '未知错误'}`,
        )
      }
    }),
)
