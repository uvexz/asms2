import type { ComposeBodyMode, StoredComposeDraft } from './compose-types'

/**
 * 本机写信草稿：每个写信窗口一个 id，各自保存，互不覆盖。
 * 附件（base64）不写入 localStorage；草稿按登录用户隔离。
 */

const V1_KEY = 'asms2:compose:draft:v1'
const V2_ROOT = 'asms2:compose:draft:v2'

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function scope(ownerId?: string): string {
  return ownerId ?? 'guest'
}

function v2Prefix(ownerId?: string): string {
  return `${V2_ROOT}:${scope(ownerId)}:`
}

function v1Key(ownerId?: string): string {
  return ownerId ? `${V1_KEY}:${ownerId}` : V1_KEY
}

function readString(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key]
  return typeof value === 'string' ? value : undefined
}

function readMode(value: unknown): ComposeBodyMode | undefined {
  return value === 'markdown' || value === 'plain' ? value : undefined
}

function parseDraft(raw: unknown, id: string): StoredComposeDraft | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const updatedAt = typeof record.updatedAt === 'number' ? record.updatedAt : 0
  return {
    id,
    fromId: readString(record, 'fromId'),
    to: readString(record, 'to'),
    cc: readString(record, 'cc'),
    bcc: readString(record, 'bcc'),
    subject: readString(record, 'subject'),
    text: readString(record, 'text'),
    mode: readMode(record.mode),
    inReplyTo: readString(record, 'inReplyTo'),
    updatedAt,
  }
}

export function hasDraftContent(draft: {
  to?: string
  cc?: string
  bcc?: string
  subject?: string
  text?: string
}): boolean {
  return Boolean(
    draft.to?.trim() ||
    draft.cc?.trim() ||
    draft.bcc?.trim() ||
    draft.subject?.trim() ||
    draft.text?.trim(),
  )
}

/** 把旧版单草稿迁成 v2，之后只读写 v2。 */
function migrateLegacyDraft(store: Storage, ownerId?: string): void {
  const legacy = store.getItem(v1Key(ownerId))
  if (!legacy) return
  let parsed: StoredComposeDraft | null = null
  try {
    parsed = parseDraft(JSON.parse(legacy), crypto.randomUUID())
  } catch {
    // 坏 JSON 不妨碍写信；旧键留着也无意义，顺手清掉
    store.removeItem(v1Key(ownerId))
    return
  }
  if (parsed && hasDraftContent(parsed)) {
    parsed.updatedAt = Date.now()
    try {
      store.setItem(`${v2Prefix(ownerId)}${parsed.id}`, JSON.stringify(parsed))
    } catch {
      // 存储写满时保留旧键，等空间恢复后再迁
      return
    }
  }
  store.removeItem(v1Key(ownerId))
}

/** 当前用户最晚修改、且不在已打开窗口里的草稿。 */
export function loadLatestComposeDraft(
  ownerId: string | undefined,
  openDraftIds: ReadonlySet<string>,
): StoredComposeDraft | null {
  const store = storage()
  if (!store) return null
  migrateLegacyDraft(store, ownerId)
  const prefix = v2Prefix(ownerId)
  let latest: StoredComposeDraft | null = null

  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index)
    if (!key?.startsWith(prefix)) continue
    const id = key.slice(prefix.length)
    if (openDraftIds.has(id)) continue
    try {
      const draft = parseDraft(JSON.parse(store.getItem(key) ?? 'null'), id)
      if (!draft || !hasDraftContent(draft)) continue
      if (!latest || draft.updatedAt > latest.updatedAt) latest = draft
    } catch {
      // 单条坏草稿跳过，不影响其他草稿
    }
  }
  return latest
}

export function saveComposeDraft(
  ownerId: string | undefined,
  draft: StoredComposeDraft,
): void {
  const store = storage()
  if (!store) return
  const key = `${v2Prefix(ownerId)}${draft.id}`
  if (!hasDraftContent(draft)) {
    store.removeItem(key)
    return
  }
  try {
    store.setItem(key, JSON.stringify({ ...draft, updatedAt: Date.now() }))
  } catch {
    // 隐私模式或配额满：与旧实现一致，静默忽略
  }
}

export function removeComposeDraft(
  ownerId: string | undefined,
  id: string,
): void {
  storage()?.removeItem(`${v2Prefix(ownerId)}${id}`)
}
