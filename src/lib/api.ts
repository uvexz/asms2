import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import type { InfiniteData, QueryClient } from '@tanstack/react-query'

import type { ErrorCode, Result } from '#/server/errors'
import type { MailboxView } from '#/server/mail/mailbox'
import type { MessageListItem } from '#/server/mail/message'
import {
  getMessageFn,
  getThreadFn,
  getQuotaFn,
  listDomainsFn,
  listMailboxesFn,
  listMessagesFn,
} from '#/server/fns/mail'
import {
  getPublicLoginConfigFn,
  getPublicSiteFn,
  getSessionFn,
  getLocaleFn,
} from '#/server/fns/site'

import { MAILBOX_LIST_LIMIT } from '#/lib/limits'
import { queryKeys } from '#/lib/query-keys'
import type { MailFolder, MessageListFilters } from '#/lib/query-keys'
import { DEFAULT_LOCALE } from '#/i18n/config'
import { translateForLocale } from '#/i18n'

export type { MailFolder, MessageListFilters }

export function unwrapError(error: {
  code: ErrorCode
  message: string
  key?: string
  params?: Record<string, string | number>
}) {
  const wrapped = new Error(error.message) as Error & {
    code?: string
    key?: string
    params?: Record<string, string | number>
  }
  wrapped.code = error.code
  if (error.key) wrapped.key = error.key
  if (error.params) wrapped.params = error.params
  return wrapped
}

export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw unwrapError(result.error)
  return result.data
}

/** 会话走 query 缓存：路由 beforeLoad 每次导航都会跑，但不该每次都发 RPC */
export const sessionQuery = queryOptions({
  queryKey: queryKeys.session,
  queryFn: () => getSessionFn(),
  // 10s 缓存仍能拦截 Link hover 意图预取与连续切页，但把「管理员封禁/降权后
  // 用户还能渲染页面、一点就 403」的错位窗口从 30s 压到 10s（审计 M7）。
  // 服务端每个 fn 都重新校验，所以这只是体验问题，不是越权。
  staleTime: 10_000,
})

/** 公开站点信息：根 loader 复用 30s 缓存，避免 router.invalidate() 后无差别重拉 */
export const publicSiteQuery = queryOptions({
  queryKey: queryKeys.publicSite,
  queryFn: () => getPublicSiteFn(),
  staleTime: 30_000,
})

/** 当前语言：只在切换语言时更新缓存，其余时间不再请求 */
export const localeQuery = queryOptions({
  queryKey: queryKeys.locale,
  queryFn: () => getLocaleFn(),
  staleTime: Number.POSITIVE_INFINITY,
})

/** 登录方式配置只给登录/注册/设置页用，不再塞进根 loader */
export const loginConfigQuery = queryOptions({
  queryKey: queryKeys.publicLoginConfig,
  queryFn: () => getPublicLoginConfigFn(),
  staleTime: 60_000,
})

/** 侧栏邮箱列表（无限分页）：别名邮箱不设总量上限,不能只显示前 200 个。 */
export function mailboxesInfiniteQuery() {
  return infiniteQueryOptions({
    queryKey: [...queryKeys.mailboxes, 'pages'] as const,
    queryFn: async ({ pageParam }) =>
      unwrap(await listMailboxesFn({ data: { offset: pageParam } })),
    initialPageParam: 0,
    getNextPageParam: (last, all) =>
      last.length === MAILBOX_LIST_LIMIT
        ? all.length * MAILBOX_LIST_LIMIT
        : undefined,
    staleTime: 15_000,
    refetchInterval: 60_000,
  })
}

export const quotaQuery = queryOptions({
  queryKey: queryKeys.quota,
  queryFn: async () => unwrap(await getQuotaFn()),
  staleTime: 10_000,
})

export function domainsQuery(kind: 'permanent' | 'temp') {
  return queryOptions({
    queryKey: queryKeys.domains(kind),
    queryFn: async () => unwrap(await listDomainsFn({ data: { kind } })),
    staleTime: 60_000,
  })
}

export interface MessagePage {
  items: MessageListItem[]
  nextCursor: string | null
}

export function messageQuery(messageId: string) {
  return queryOptions({
    queryKey: queryKeys.message.detail(messageId),
    queryFn: async () =>
      unwrap(await getMessageFn({ data: { id: messageId } })),
    staleTime: 30_000,
  })
}

/** 列表的唯一数据源：组件与路由 loader 共用同一份 query key/参数 */
export function threadQuery(messageId: string) {
  return queryOptions({
    queryKey: queryKeys.message.thread(messageId),
    queryFn: async () => unwrap(await getThreadFn({ data: { id: messageId } })),
    staleTime: 30_000,
  })
}

export function messagesInfiniteQuery(filters: MessageListFilters) {
  return infiniteQueryOptions({
    queryKey: queryKeys.messages.list(filters),
    queryFn: async ({ pageParam }) =>
      unwrap(await listMessagesFn({ data: { ...filters, cursor: pageParam } })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    /**
     * 新鲜度由 20s 轮询负责（它只刷新首页）。
     * infinite query 的 refetch 语义是"把已加载的每一页从头串行重取一遍"，
     * staleTime 设成 5s 会让每次重新挂载/再次导航都变成 N 次 RPC。
     */
    staleTime: 20_000,
    refetchOnMount: false,
  })
}

export async function fetchMessageFirstPage(filters: MessageListFilters) {
  return unwrap(await listMessagesFn({ data: { ...filters } }))
}

/**
 * 本地写操作（星标/已读）的时间戳。
 *
 * 轮询拿到的是"请求发出那一刻"的快照：写入发生在请求发出之后时，响应回来会把
 * 新值盖回旧值。这里记下写入时刻，合并首页时保住晚于 `since` 的本地结果，
 * 等下一轮轮询自然收敛（服务端已经是新值）。
 */
const localWrites = new Map<string, number>()
const LOCAL_WRITE_TTL = 60_000

export function noteMessageWrite(id: string) {
  const now = Date.now()
  localWrites.set(id, now)

  if (localWrites.size > 200) {
    const cutoff = now - LOCAL_WRITE_TTL
    for (const [key, at] of localWrites) {
      if (at < cutoff) localWrites.delete(key)
    }
  }
}

function locallyWrittenSince(id: string, since: number) {
  const at = localWrites.get(id)
  return at !== undefined && at > since
}

export interface MergeMessagePageOptions {
  /** 刷新请求发出的时刻；晚于它发生的本地写不会被覆盖 */
  since?: number
}

/**
 * 把刷新结果并回无限列表。
 *
 * 只有一页时整页替换；已加载多页时**不能**动第一页的 `nextCursor`——它是第 2 页的
 * 起点，改了就会出现"新邮件到达后有一封从列表消失"的空洞。多页场景只把新到达的
 * 邮件并到前面，并保留旧边界之外的尾部，避免漏信。
 */
export function mergeMessageFirstPage(
  client: QueryClient,
  filters: MessageListFilters,
  page: MessagePage,
  options: MergeMessagePageOptions = {},
) {
  const since = options.since ?? Date.now()

  client.setQueryData<InfiniteData<MessagePage>>(
    queryKeys.messages.list(filters),
    (old) => {
      // 首屏还没落地就收到刷新结果：直接种进去，别把已经取回的数据丢掉
      if (!old || old.pages.length === 0) {
        return { pages: [page], pageParams: [undefined] }
      }

      const previous = new Map(
        old.pages[0].items.map((item) => [item.id, item]),
      )

      const keepLocal = (item: MessageListItem): MessageListItem => {
        if (!locallyWrittenSince(item.id, since)) return item
        const prev = previous.get(item.id)
        return prev
          ? { ...item, isRead: prev.isRead, isStarred: prev.isStarred }
          : item
      }

      const items = page.items.map(keepLocal)

      // 单页：没有跨页边界，整页替换是安全且最准确的
      if (old.pages.length === 1) {
        return {
          ...old,
          pages: [{ ...old.pages[0], items, nextCursor: page.nextCursor }],
        }
      }

      const freshIds = new Set(items.map((item) => item.id))
      const bottom = items.at(-1)?.receivedAt ?? Number.POSITIVE_INFINITY
      const tail = old.pages[0].items.filter(
        (item) => !freshIds.has(item.id) && item.receivedAt < bottom,
      )

      return {
        ...old,
        pages: [
          { ...old.pages[0], items: [...items, ...tail] },
          ...old.pages.slice(1),
        ],
      }
    },
  )
}

export async function refreshMessageFirstPage(
  client: QueryClient,
  filters: MessageListFilters,
) {
  const since = Date.now()
  const page = await fetchMessageFirstPage(filters)
  mergeMessageFirstPage(client, filters, page, { since })
  return page
}

/** 新建邮箱后直接前插进无限分页缓存首页，避免整列表多页串联重取 */
export function prependMailboxToCaches(
  client: QueryClient,
  created: MailboxView,
) {
  client.setQueryData<InfiniteData<MailboxView[]>>(
    [...queryKeys.mailboxes, 'pages'],
    (old) => {
      if (!old || old.pages.length === 0) {
        return { pages: [[created]], pageParams: [0] }
      }
      return {
        ...old,
        pages: old.pages.map((page, index) => {
          const filtered = page.filter((item) => item.id !== created.id)
          return index === 0 ? [created, ...filtered] : filtered
        }),
      }
    },
  )
}

/** 修改邮箱属性（如发件名）后，用服务端返回的完整视图替换列表中的对应行 */
export function replaceMailboxInCaches(
  client: QueryClient,
  updated: MailboxView,
) {
  client.setQueryData<InfiniteData<MailboxView[]>>(
    [...queryKeys.mailboxes, 'pages'],
    (old) =>
      old
        ? {
            ...old,
            pages: old.pages.map((page) =>
              page.map((item) => (item.id === updated.id ? updated : item)),
            ),
          }
        : old,
  )
}

/** 未读数是服务端算好的绝对值；用 delta 会在连点/重试/跨端时漂移 */
export function setMailboxUnread(
  client: QueryClient,
  mailboxId: string,
  unreadCount: number,
) {
  client.setQueryData<InfiniteData<MailboxView[]>>(
    [...queryKeys.mailboxes, 'pages'],
    (old) => {
      if (!old) return old
      return {
        ...old,
        pages: old.pages.map((page) =>
          page.map((item) =>
            item.id === mailboxId ? { ...item, unreadCount } : item,
          ),
        ),
      }
    },
  )
}

/** 删除邮箱后把它的邮件从所有列表/详情缓存里摘掉，并清理邮箱缓存 */
export function removeMailboxFromCaches(
  client: QueryClient,
  mailboxId: string,
) {
  client.setQueryData<InfiniteData<MailboxView[]>>(
    [...queryKeys.mailboxes, 'pages'],
    (old) =>
      old
        ? {
            ...old,
            pages: old.pages.map((page) =>
              page.filter((item) => item.id !== mailboxId),
            ),
          }
        : old,
  )

  client.setQueriesData<InfiniteData<MessagePage>>(
    { queryKey: queryKeys.messages.all },
    (old) =>
      old
        ? {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              items: page.items.filter((item) => item.mailboxId !== mailboxId),
            })),
          }
        : old,
  )

  client.removeQueries({
    predicate: (query) =>
      query.queryKey[0] === queryKeys.message.all[0] &&
      (query.state.data as { mailboxId?: string } | undefined)?.mailboxId ===
        mailboxId,
  })
}

type MessageDetail = Exclude<
  Awaited<ReturnType<typeof getMessageFn>>,
  { ok: false }
>['data']

type MessagePatch = Partial<Pick<MessageListItem, 'isRead' | 'isStarred'>>

/** 局部更新所有邮件列表/详情缓存，避免一次操作触发全部分页重新请求 */
export function patchMessageCaches(
  client: QueryClient,
  id: string,
  patch: MessagePatch,
) {
  // 逐个查询处理：星标/未读虚拟视图在字段变化后要移除条目，而
  // setQueriesData 的 updater 拿不到 queryKey，无法判断当前是哪个视图。
  for (const query of client
    .getQueryCache()
    .findAll({ queryKey: queryKeys.messages.all })) {
    const filters = query.queryKey[1] as MessageListFilters | undefined
    client.setQueryData<InfiniteData<MessagePage>>(query.queryKey, (old) => {
      if (!old) return old
      const patched = old.pages.map((page) => ({
        ...page,
        items: page.items.map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      }))
      // 从「星标 / 未读」视图里移除已经不再满足条件的条目
      const filtered =
        filters?.folder === 'starred' && patch.isStarred === false
          ? patched.map((page) => ({
              ...page,
              items: page.items.filter((item) => item.id !== id),
            }))
          : filters?.folder === 'unread' && patch.isRead === true
            ? patched.map((page) => ({
                ...page,
                items: page.items.filter((item) => item.id !== id),
              }))
            : patched

      // 线程未读态按当前缓存重新计算；服务端下一轮轮询仍会校正
      const unreadByThread = new Map<string, boolean>()
      for (const page of filtered) {
        for (const item of page.items) {
          if (!item.threadKey) continue
          if (!item.isRead) unreadByThread.set(item.threadKey, true)
        }
      }
      return {
        ...old,
        pages: filtered.map((page) => ({
          ...page,
          items: page.items.map((item) =>
            item.threadKey
              ? {
                  ...item,
                  threadUnread: unreadByThread.get(item.threadKey) ?? false,
                }
              : item,
          ),
        })),
      }
    })
  }

  client.setQueryData<MessageDetail>(queryKeys.message.detail(id), (old) =>
    old ? { ...old, ...patch } : old,
  )
}

export function removeMessageFromCaches(client: QueryClient, id: string) {
  client.setQueriesData<InfiniteData<MessagePage>>(
    { queryKey: queryKeys.messages.all },
    (old) =>
      old
        ? {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              items: page.items.filter((item) => item.id !== id),
            })),
          }
        : old,
  )

  client.removeQueries({ queryKey: queryKeys.message.detail(id), exact: true })
}

/**
 * 退出 / 切换账号时清空用户态缓存。
 * 公开站点与登录配置与账号无关，留着可以省掉登录后的一次重复请求。
 */
export function clearUserCaches(client: QueryClient) {
  localWrites.clear()
  client.removeQueries({
    predicate: (query) =>
      query.queryKey[0] !== queryKeys.publicLoginConfig[0] &&
      query.queryKey[0] !== queryKeys.publicSite[0],
  })
}

export function formatTime(
  ms: number,
  locale: string = DEFAULT_LOCALE,
): string {
  const date = new Date(ms)
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  if (sameDay) {
    return date.toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
    })
  }
  const sameYear = date.getFullYear() === now.getFullYear()
  return date.toLocaleDateString(locale, {
    month: '2-digit',
    day: '2-digit',
    ...(sameYear ? {} : { year: '2-digit' }),
  })
}

export function formatDateTime(
  ms: number,
  locale: string = DEFAULT_LOCALE,
): string {
  return new Date(ms).toLocaleString(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function remainingLabel(
  expiresAt: number | null,
  locale: string = DEFAULT_LOCALE,
): string {
  if (!expiresAt) return ''
  const diff = expiresAt - Date.now()
  if (diff <= 0) return translateForLocale(locale, 'common:time.expired')
  const minutes = Math.floor(diff / 60_000)
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60)
    return translateForLocale(locale, 'common:time.hours', {
      hours,
      minutes: minutes % 60,
    })
  }
  return translateForLocale(locale, 'common:time.minutes', {
    count: Math.max(minutes, 1),
  })
}
