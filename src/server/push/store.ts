import { and, asc, eq, sql } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import { pushChannel } from '#/db/schema'
import type { PushScope } from '#/lib/push-channels'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

export type PushChannelRow = typeof pushChannel.$inferSelect

export interface PushChannelView {
  id: string
  channel: string
  label: string | null
  tokenLast4: string
  notifyEnabled: boolean
  notifyScope: PushScope
  lastNotifiedAt: number | null
  lastError: string | null
  lastErrorAt: number | null
  createdAt: number
}

export function toPushChannelView(row: PushChannelRow): PushChannelView {
  return {
    id: row.id,
    channel: row.channel,
    label: row.label,
    tokenLast4: row.tokenLast4,
    notifyEnabled: row.notifyEnabled,
    notifyScope: row.notifyScope,
    lastNotifiedAt: row.lastNotifiedAt?.getTime() ?? null,
    lastError: row.lastError,
    lastErrorAt: row.lastErrorAt?.getTime() ?? null,
    createdAt: row.createdAt.getTime(),
  }
}

export async function listPushChannels(
  userId: string,
): Promise<PushChannelRow[]> {
  return db
    .select()
    .from(pushChannel)
    .where(eq(pushChannel.userId, userId))
    .orderBy(asc(pushChannel.createdAt), asc(pushChannel.id))
}

export async function countPushChannels(userId: string): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)` })
    .from(pushChannel)
    .where(eq(pushChannel.userId, userId))
  return Number(rows[0]?.count ?? 0)
}

export async function getPushChannel(
  userId: string,
  id: string,
): Promise<PushChannelRow | null> {
  const row = (
    await db
      .select()
      .from(pushChannel)
      .where(and(eq(pushChannel.id, id), eq(pushChannel.userId, userId)))
      .limit(1)
  ).at(0)
  return row ?? null
}

export interface CreatePushChannelInput {
  userId: string
  channel: string
  tokenEnc: string
  tokenLast4: string
  label: string | null
  locale: string
}

export async function createPushChannel(
  input: CreatePushChannelInput,
): Promise<PushChannelRow> {
  const row: PushChannelRow = {
    id: idPart(),
    userId: input.userId,
    channel: input.channel,
    tokenEnc: input.tokenEnc,
    tokenLast4: input.tokenLast4,
    label: input.label,
    locale: input.locale,
    notifyEnabled: true,
    notifyScope: 'all',
    lastNotifiedAt: null,
    lastError: null,
    lastErrorAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }
  await db.insert(pushChannel).values(row)
  return row
}

export interface UpdatePushChannelPatch {
  notifyEnabled?: boolean
  notifyScope?: PushScope
  label?: string | null
}

export async function updatePushChannel(
  userId: string,
  id: string,
  patch: UpdatePushChannelPatch,
): Promise<PushChannelRow | null> {
  const rows = await db
    .update(pushChannel)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(pushChannel.id, id), eq(pushChannel.userId, userId)))
    .returning()
  return rows[0] ?? null
}

export async function deletePushChannel(
  userId: string,
  id: string,
): Promise<boolean> {
  const rows = await db
    .delete(pushChannel)
    .where(and(eq(pushChannel.id, id), eq(pushChannel.userId, userId)))
    .returning({ id: pushChannel.id })
  return rows.length > 0
}

/** 推送结果回写：成功更新时间并清空错误，失败只记最近错误，不抛 */
export async function recordPushOutcome(
  id: string,
  result: { ok: true } | { ok: false; error: string },
): Promise<void> {
  try {
    if (result.ok) {
      await db
        .update(pushChannel)
        .set({
          lastNotifiedAt: new Date(),
          lastError: null,
          lastErrorAt: null,
        })
        .where(eq(pushChannel.id, id))
      return
    }
    await db
      .update(pushChannel)
      .set({
        lastError: result.error.slice(0, 300),
        lastErrorAt: new Date(),
      })
      .where(eq(pushChannel.id, id))
  } catch (error) {
    console.error('[push] record outcome failed:', error)
  }
}
