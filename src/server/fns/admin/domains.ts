import { createServerFn } from '@tanstack/react-start'
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db/client'
import { domain, mailbox, providerConfig, userLevel } from '#/db/schema'
import { requireAdmin } from '#/server/auth/guards'
import { invalidatePublicLoginConfig } from '#/server/auth/public-providers'
import { AppError, attempt } from '#/server/errors'
import { decryptSecret } from '#/server/crypto/secret-box'
import { isValidMailHostname } from '#/server/mail/address'
import { getProviderById } from '#/server/mail/provider-config'
import { bumpLevelsVersion } from '#/server/levels-cache'
import { removeDomainFromWhitelistJson } from '#/server/levels'
import { getProvider, ProviderError } from '#/server/providers'
import type { DnsRecord, ProviderRuntimeConfig } from '#/server/providers'

import { idPart, audit } from './shared'

/** 新域名追加到列表末尾，不打断管理员已经排好的顺序 */
async function nextDomainSortOrder(): Promise<number> {
  const row = (
    await db
      .select({ max: sql<number>`coalesce(max(${domain.sortOrder}), -1)` })
      .from(domain)
  ).at(0)
  return Number(row?.max ?? -1) + 1
}

export const adminListDomainsFn = createServerFn({ method: 'GET' }).handler(
  async () =>
    attempt(async () => {
      await requireAdmin()
      const rows = await db
        .select({
          domain: domain,
          providerLabel: providerConfig.label,
          providerKind: providerConfig.kind,
        })
        .from(domain)
        .leftJoin(
          providerConfig,
          eq(providerConfig.id, domain.providerConfigId),
        )
        // 管理端拖拽排序优先；历史数据 sortOrder 全为 0，按创建时间倒序兜底
        .orderBy(asc(domain.sortOrder), desc(domain.createdAt))
      return rows.map((row) => ({
        ...row.domain,
        providerLabel: row.providerLabel ?? '',
        providerKind: row.providerKind ?? 'resend',
        providerCapabilities: getProvider(row.providerKind ?? 'resend')
          .capabilities,
      }))
    }),
)

const createDomainSchema = z.object({
  hostname: z
    .string()
    .min(3)
    .max(253)
    .transform((value) => value.trim().toLowerCase().replace(/\.$/, ''))
    .refine(isValidMailHostname, '域名格式不正确'),
  providerConfigId: z.string(),
  allowPermanentCreate: z.boolean().default(true),
  allowTempCreate: z.boolean().default(true),
  allowAgentCreate: z.boolean().default(true),
})

export const adminCreateDomainFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => createDomainSchema.parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const hostname = data.hostname.toLowerCase()
      const exists = await db
        .select({ id: domain.id })
        .from(domain)
        .where(eq(domain.hostname, hostname))
        .limit(1)
      if (exists.length > 0) {
        throw new AppError('conflict', '该域名已存在', 409)
      }

      const resolved = await getProviderById(data.providerConfigId)
      // 没有域名 API 的服务商（Cloudflare Email Routing）走手动接入：
      // 管理员自己在服务商侧配置 MX 与收信规则，再回本站标记已验证。
      const createDomain = resolved.provider.createDomain
      const created = createDomain
        ? await createDomain(hostname, resolved.runtime)
        : { providerDomainId: null, records: [], status: 'pending' }

      await db.insert(domain).values({
        id: idPart(),
        hostname,
        providerConfigId: data.providerConfigId,
        providerDomainId: created.providerDomainId,
        allowPermanentCreate: data.allowPermanentCreate,
        allowTempCreate: data.allowTempCreate,
        allowAgentCreate: data.allowAgentCreate,
        status: created.status as 'pending' | 'verified' | 'failed',
        sortOrder: await nextDomainSortOrder(),
        dnsRecordsJson: JSON.stringify(created.records),
        lastCheckedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      })

      invalidatePublicLoginConfig()
      await audit(actor.id, 'domain.create', 'domain', hostname)
      return { hostname, manual: !createDomain }
    }),
  )

export const adminVerifyDomainFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const row = (
        await db.select().from(domain).where(eq(domain.id, data.id)).limit(1)
      ).at(0)
      if (!row) throw new AppError('not_found', '域名不存在', 404)

      const resolved = await getProviderById(row.providerConfigId)
      if (!row.providerDomainId || !resolved.provider.verifyDomain) {
        throw new AppError('not_implemented', '该服务商不支持域名验证', 501)
      }

      await resolved.provider.verifyDomain(
        row.providerDomainId,
        resolved.runtime,
      )
      const status = await resolved.provider.getDomain?.(
        row.providerDomainId,
        resolved.runtime,
      )

      await db
        .update(domain)
        .set({
          status: (status?.status ?? 'pending') as
            'pending' | 'verified' | 'failed',
          dnsRecordsJson: status?.records
            ? JSON.stringify(status.records)
            : row.dnsRecordsJson,
          lastCheckedAt: new Date(),
          verifiedAt:
            status?.status === 'verified' ? new Date() : row.verifiedAt,
          updatedAt: new Date(),
        })
        .where(eq(domain.id, row.id))

      invalidatePublicLoginConfig()
      await audit(actor.id, 'domain.verify', 'domain', row.hostname)
      return { status: status?.status ?? 'pending' }
    }),
  )

/**
 * 域名生命周期（删除/停用）调用服务商侧可选能力。
 * 不强制 providerConfig.status === 'active'：即使服务商本身已停用，也应允许清理网关上的域名。
 */
async function resolveDomainLifecycleProvider(providerConfigId: string) {
  const cfg = (
    await db
      .select()
      .from(providerConfig)
      .where(eq(providerConfig.id, providerConfigId))
      .limit(1)
  ).at(0)
  if (!cfg) {
    throw new AppError('provider_error', '服务商配置不存在', 404)
  }
  const runtime: ProviderRuntimeConfig = {
    apiKey: decryptSecret(cfg.apiKeyEnc),
    apiBaseUrl: cfg.apiBaseUrl ?? undefined,
    accountId: cfg.externalAccountId ?? undefined,
  }
  return { provider: getProvider(cfg.kind), runtime }
}

async function runLifecycleCall(fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
  } catch (error) {
    if (error instanceof ProviderError) {
      throw new AppError('provider_error', error.message, 502)
    }
    throw error
  }
}

export const adminUpdateDomainFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        id: z.string(),
        allowPermanentCreate: z.boolean().optional(),
        allowTempCreate: z.boolean().optional(),
        allowAgentCreate: z.boolean().optional(),
        receivingEnabled: z.boolean().optional(),
        sendingEnabled: z.boolean().optional(),
        isDefaultPermanent: z.boolean().optional(),
        isDefaultTemp: z.boolean().optional(),
        status: z
          .enum(['pending', 'verified', 'failed', 'disabled'])
          .optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const { id, ...patch } = data
      const currentRow = (
        await db
          .select({
            id: domain.id,
            hostname: domain.hostname,
            providerConfigId: domain.providerConfigId,
            providerDomainId: domain.providerDomainId,
          })
          .from(domain)
          .where(eq(domain.id, id))
          .limit(1)
      ).at(0)
      if (!currentRow) {
        throw new AppError('not_found', '域名不存在', 404)
      }
      if (patch.status !== undefined) {
        const resolved = await resolveDomainLifecycleProvider(
          currentRow.providerConfigId,
        )
        const setDomainEnabled = resolved.provider.setDomainEnabled
        if (setDomainEnabled) {
          const providerDomainId =
            currentRow.providerDomainId ?? currentRow.hostname
          const enabled = patch.status !== 'disabled'
          await runLifecycleCall(() =>
            setDomainEnabled(providerDomainId, enabled, resolved.runtime),
          )
        }
      }
      if (patch.sendingEnabled) {
        const provider = (
          await db
            .select({ kind: providerConfig.kind })
            .from(domain)
            .innerJoin(
              providerConfig,
              eq(providerConfig.id, domain.providerConfigId),
            )
            .where(eq(domain.id, id))
            .limit(1)
        ).at(0)
        if (provider && !getProvider(provider.kind).capabilities.send) {
          throw new AppError(
            'validation_failed',
            '该服务商现阶段不支持发信，不能开启发信',
          )
        }
      }
      const now = new Date()
      const updated = await db
        .update(domain)
        .set({
          ...patch,
          ...(patch.status === 'verified' ? { verifiedAt: now } : {}),
          ...(patch.status && patch.status !== 'verified'
            ? { verifiedAt: null }
            : {}),
          updatedAt: now,
        })
        .where(eq(domain.id, id))
        .returning({ id: domain.id })
      if (updated.length === 0) {
        throw new AppError('not_found', '域名不存在', 404)
      }
      // 默认域是单值语义：打开一个就清掉其他域的同一标记，
      // 否则列表会出现多个「默认」，实际选中谁取决于排序。
      if (patch.isDefaultPermanent) {
        await db
          .update(domain)
          .set({ isDefaultPermanent: false })
          .where(and(eq(domain.isDefaultPermanent, true), ne(domain.id, id)))
      }
      if (patch.isDefaultTemp) {
        await db
          .update(domain)
          .set({ isDefaultTemp: false })
          .where(and(eq(domain.isDefaultTemp, true), ne(domain.id, id)))
      }
      invalidatePublicLoginConfig()
      await audit(actor.id, 'domain.update', 'domain', id, patch)
      return { id }
    }),
  )

export const adminReorderDomainsFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        ids: z.array(z.string()).min(1).max(500),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const ids = [...new Set(data.ids)]
      if (ids.length !== data.ids.length) {
        throw new AppError('validation_failed', '域名排序数据无效', 400)
      }

      // 必须提交完整列表：否则漏掉的域名会停在旧序号上，前台顺序变成随机的
      const existing = await db.select({ id: domain.id }).from(domain)
      const current = new Set(existing.map((row) => row.id))
      if (ids.length !== current.size || ids.some((id) => !current.has(id))) {
        throw new AppError('conflict', '域名列表已变化，请刷新后重试', 409)
      }

      const now = new Date()
      await db.batch(
        ids.map((id, index) =>
          db
            .update(domain)
            .set({ sortOrder: index, updatedAt: now })
            .where(eq(domain.id, id)),
        ) as never,
      )

      invalidatePublicLoginConfig()
      await audit(actor.id, 'domain.reorder', 'domain', undefined, { ids })
      return { ids }
    }),
  )

export const adminDeleteDomainFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => z.object({ id: z.string() }).parse(data))
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const used = await db
        .select({ count: sql<number>`count(*)` })
        .from(mailbox)
        // 墓碑仍引用 domain（外键 restrict），保留期内也会阻塞删除；
        // 不能只看 status='deleted' 就放行，否则本地库开外键时会直接报错。
        .where(eq(mailbox.domainId, data.id))
      if (Number(used[0]?.count ?? 0) > 0) {
        throw new AppError('conflict', '该域名下仍有邮箱，不能删除', 409)
      }
      const domainRow = (
        await db
          .select({
            hostname: domain.hostname,
            providerConfigId: domain.providerConfigId,
            providerDomainId: domain.providerDomainId,
          })
          .from(domain)
          .where(eq(domain.id, data.id))
          .limit(1)
      ).at(0)
      if (!domainRow) {
        throw new AppError('not_found', '域名不存在', 404)
      }
      // 先在服务商侧清理域名/DKIM/白名单（支持该能力的适配器），成功后再删本地库，避免网关残留孤儿域名
      const resolved = await resolveDomainLifecycleProvider(
        domainRow.providerConfigId,
      )
      const providerDeleteDomain = resolved.provider.deleteDomain
      if (providerDeleteDomain) {
        const providerDomainId =
          domainRow.providerDomainId ?? domainRow.hostname
        await runLifecycleCall(() =>
          providerDeleteDomain(providerDomainId, resolved.runtime),
        )
      }
      // 清理等级三类域名白名单（主邮箱/别名/Agent）里的引用。
      // 若原白名单被删到空，写 '[]' 表示「空名单拒绝全部域名」，绝不写 null（null = 不限制，会把受限等级放宽到全部域名）。
      const levelRows = await db
        .select({
          id: userLevel.id,
          permanent: userLevel.permanentDomainIdsJson,
          temp: userLevel.tempDomainIdsJson,
          agent: userLevel.agentDomainIdsJson,
        })
        .from(userLevel)
      const levelUpdates = []
      for (const row of levelRows) {
        const permanent = removeDomainFromWhitelistJson(row.permanent, data.id)
        const temp = removeDomainFromWhitelistJson(row.temp, data.id)
        const agent = removeDomainFromWhitelistJson(row.agent, data.id)
        if (
          permanent !== row.permanent ||
          temp !== row.temp ||
          agent !== row.agent
        ) {
          levelUpdates.push(
            db
              .update(userLevel)
              .set({
                permanentDomainIdsJson: permanent,
                tempDomainIdsJson: temp,
                agentDomainIdsJson: agent,
              })
              .where(eq(userLevel.id, row.id)),
          )
        }
      }

      await db.batch([
        db.delete(domain).where(eq(domain.id, data.id)),
        ...(levelUpdates as never[]),
      ])
      if (levelUpdates.length > 0) {
        await bumpLevelsVersion()
      }
      invalidatePublicLoginConfig()
      await audit(actor.id, 'domain.delete', 'domain', data.id)
      return { id: data.id }
    }),
  )

export const adminDiscoverProviderDomainsFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z.object({ providerConfigId: z.string() }).parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      await requireAdmin()
      const resolved = await getProviderById(data.providerConfigId)
      if (!resolved.provider.listDomains) {
        throw new AppError(
          'not_implemented',
          `${resolved.config.label} 不支持读取账号域名列表`,
          501,
        )
      }

      const discovered = await resolved.provider.listDomains(resolved.runtime)
      const existing = await db
        .select({ hostname: domain.hostname })
        .from(domain)
      const taken = new Set(existing.map((row) => row.hostname))
      const seen = new Set<string>()
      const candidates: {
        providerDomainId: string
        hostname: string
        status: string
      }[] = []

      for (const item of discovered) {
        const hostname = item.hostname.trim().toLowerCase()
        if (!hostname || taken.has(hostname) || seen.has(hostname)) continue
        seen.add(hostname)
        candidates.push({
          providerDomainId: item.providerDomainId,
          hostname,
          status: item.status,
        })
      }

      return {
        providerLabel: resolved.config.label,
        domains: candidates,
      }
    }),
  )

export const adminImportProviderDomainsFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z
      .object({
        providerConfigId: z.string(),
        providerDomainIds: z.array(z.string()).min(1).max(100),
      })
      .parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const actor = await requireAdmin()
      const resolved = await getProviderById(data.providerConfigId)
      if (!resolved.provider.listDomains) {
        throw new AppError(
          'not_implemented',
          `${resolved.config.label} 不支持读取账号域名列表`,
          501,
        )
      }

      // 不信任前端传来的域名：以服务商返回的列表为准重新核对一遍
      const discovered = await resolved.provider.listDomains(resolved.runtime)
      const byId = new Map(
        discovered.map((item) => [item.providerDomainId, item]),
      )

      const existing = await db
        .select({ hostname: domain.hostname })
        .from(domain)
      const taken = new Set(existing.map((row) => row.hostname))
      const details: {
        providerDomainId: string
        hostname: string
        status: 'pending' | 'verified' | 'failed' | 'disabled'
        records: DnsRecord[]
      }[] = []

      for (const id of new Set(data.providerDomainIds)) {
        const item = byId.get(id)
        if (!item) continue
        const hostname = item.hostname.trim().toLowerCase()
        if (!hostname || taken.has(hostname)) continue
        taken.add(hostname)

        const detail = resolved.provider.getDomain
          ? await resolved.provider.getDomain(id, resolved.runtime)
          : null
        const status = detail?.status ?? item.status
        details.push({
          providerDomainId: id,
          hostname,
          status: ['pending', 'verified', 'failed', 'disabled'].includes(status)
            ? (status as 'pending' | 'verified' | 'failed' | 'disabled')
            : 'pending',
          records: detail?.records ?? [],
        })
      }

      if (details.length === 0) {
        throw new AppError(
          'validation_failed',
          '所选域名已被添加，或已不在服务商账号中',
          400,
        )
      }

      const now = new Date()
      const baseSortOrder = await nextDomainSortOrder()
      await db.insert(domain).values(
        details.map((item, index) => ({
          id: idPart(),
          hostname: item.hostname,
          providerConfigId: data.providerConfigId,
          providerDomainId: item.providerDomainId,
          allowPermanentCreate: true,
          allowTempCreate: true,
          status: item.status,
          sortOrder: baseSortOrder + index,
          dnsRecordsJson:
            item.records.length > 0 ? JSON.stringify(item.records) : null,
          lastCheckedAt: now,
          verifiedAt: item.status === 'verified' ? now : null,
          createdAt: now,
          updatedAt: now,
        })),
      )

      invalidatePublicLoginConfig()
      await audit(
        actor.id,
        'domain.import',
        'provider',
        data.providerConfigId,
        {
          hostnames: details.map((item) => item.hostname),
        },
      )
      return {
        imported: details.length,
        hostnames: details.map((item) => item.hostname),
      }
    }),
  )
