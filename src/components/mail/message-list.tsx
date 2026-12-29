import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import {
  RiAttachment2,
  RiInboxLine,
  RiStarFill,
  RiStarLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Skeleton } from '#/components/base/skeleton/skeleton'
import { toast } from '#/components/base/toast/toast'
import { WithTooltip } from '#/components/base/tooltip/with-tooltip'
import { ErrorState } from '#/components/application/errors/error-state'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'
import { cx } from '#/utils/cx'
import {
  formatTime,
  messageQuery,
  messagesInfiniteQuery,
  noteMessageWrite,
  patchMessageCaches,
  refreshMessageFirstPage,
  unwrap,
} from '#/lib/api'
import { useEventConnection } from '#/lib/events'
import { updateMessageFn } from '#/server/fns/mail'

import { subscribeMailRefresh } from './refresh-bus'

const mailRoute = getRouteApi('/mail')

const POLL_INTERVAL = 20_000

export function MessageList({ selectedId }: { selectedId?: string }) {
  const { t, i18n } = useTranslation('mail')
  const search = mailRoute.useSearch()
  const navigate = useNavigate({ from: '/mail' })
  const queryClient = useQueryClient()
  const sseConnected = useEventConnection()
  const scrollRef = useRef<HTMLDivElement>(null)
  const { progress, onScroll, reset } = useScrollFade()
  const lastRefreshRef = useRef(0)

  const filters = useMemo(
    () => ({
      mailboxId: search.mailboxId,
      folder: search.folder,
      q: search.q,
    }),
    [search.mailboxId, search.folder, search.q],
  )

  const query = useInfiniteQuery(messagesInfiniteQuery(filters))

  // 只重取首页：定时轮询和手动刷新都不再触碰已加载的后续分页
  const refreshFirstPage = useCallback(async () => {
    const now = Date.now()
    // 轮询、手动刷新、切回标签页可能在同一秒内撞在一起，5s 内只放一次
    if (now - lastRefreshRef.current < 5_000) return
    lastRefreshRef.current = now
    try {
      await refreshMessageFirstPage(queryClient, filters)
      // 侧栏未读徽标由侧栏自身的 60s 定时器、SSE mail.received 事件和本地写操作维护。
      // 这里不再 invalidate mailboxes：它会串行重取无限列表的所有已加载分页。
    } catch {
      // 轮询失败不打扰用户；列表自身的错误态与重试按钮负责显式失败
    }
  }, [filters, queryClient])

  useEffect(
    () => subscribeMailRefresh(() => void refreshFirstPage()),
    [refreshFirstPage],
  )

  useEffect(() => {
    // 失败后仍继续轮询：否则一次网络抖动会让自动刷新永久停摆，只能手动重试。
    // ±15% 抖动打散多标签页节拍，避免每轮同时打向 Turso；SSE 是进程内总线，
    // 多实例部署时保留 60 秒兜底而不是拉到几分钟。
    const baseMs = sseConnected ? 60_000 : POLL_INTERVAL
    let timer: ReturnType<typeof setTimeout> | null = null
    let stopped = false
    const scheduleNext = () => {
      const delay = Math.round(baseMs * (0.85 + Math.random() * 0.3))
      timer = setTimeout(() => {
        if (stopped) return
        if (document.visibilityState !== 'hidden') void refreshFirstPage()
        scheduleNext()
      }, delay)
    }
    scheduleNext()
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [refreshFirstPage, sseConnected])

  // 首次进入某个筛选条件时，若缓存已经过期就先补一次首页：
  // 挂载时不再重取全部分页，但也不该让人对着旧列表等满一个轮询周期。
  const refreshedForFilters = useRef('')
  useEffect(() => {
    if (!query.isSuccess) return
    const key = `${filters.folder}|${filters.mailboxId ?? ''}|${filters.q ?? ''}`
    if (refreshedForFilters.current === key) return
    refreshedForFilters.current = key
    if (Date.now() - query.dataUpdatedAt > POLL_INTERVAL) {
      void refreshFirstPage()
    }
  }, [query.isSuccess, query.dataUpdatedAt, filters, refreshFirstPage])

  // 聚焦刷新全局关闭、轮询在隐藏标签页暂停，切回来必须主动补一次
  useEffect(() => {
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') void refreshFirstPage()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [refreshFirstPage])

  // 切换筛选条件后回到顶部，避免停留在上一个列表的滚动位置
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
    reset()
  }, [filters.folder, filters.mailboxId, filters.q, reset])

  // 服务端已按会话分页（每行即一个会话的最新一封），这里只按 id 去重
  const items = useMemo(() => {
    type Item = NonNullable<typeof query.data>['pages'][number]['items'][number]
    const seen = new Set<string>()
    const result: { item: Item; count: number }[] = []
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        result.push({
          // 会话内任一未读即加粗；本地标记代表行未读也算
          item: { ...item, isRead: !(item.threadUnread || !item.isRead) },
          count: item.threadCount,
        })
      }
    }
    return result
  }, [query.data])

  const starMutation = useMutation({
    mutationFn: async (input: { id: string; isStarred: boolean }) =>
      unwrap(await updateMessageFn({ data: input })),
    onMutate: (input) => {
      // 记下写入时刻：20s 轮询拿的是请求发出时的快照，不能把它盖回旧值
      noteMessageWrite(input.id)
      patchMessageCaches(queryClient, input.id, { isStarred: input.isStarred })
    },
    onError: (error: Error, input) => {
      patchMessageCaches(queryClient, input.id, { isStarred: !input.isStarred })
      toast.error(error.message)
    },
  })

  function toggleStar(id: string, starred: boolean) {
    const pendingSameRow =
      starMutation.isPending && starMutation.variables.id === id
    if (pendingSameRow) return
    starMutation.mutate({ id, isStarred: !starred })
  }

  /** 悬停/聚焦时预取详情，点进阅读器不再有一次空白 spinner */
  function prefetch(id: string) {
    void queryClient.prefetchQuery(messageQuery(id))
  }

  function open(id: string) {
    void navigate({
      to: '/mail/$messageId',
      params: { messageId: id },
      search: (prev) => ({ ...prev }),
    })
  }

  return (
    <section
      className={cx(
        'w-full shrink-0 flex-col border-e border-separator-border bg-background-primary-default md:flex md:w-[380px] lg:w-[420px]',
        // 手机端列表与阅读二选一：选中邮件时让位给阅读器
        selectedId ? 'hidden md:flex' : 'flex',
      )}
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-separator-border px-4">
        <span className="text-caption-1-semibold text-text-tertiary">
          {query.isError
            ? t('list.loadFailed')
            : t('list.loadedSessions', { count: items.length })}
        </span>
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="h-full overflow-y-auto"
        >
          {query.isError ? (
            <ErrorState
              compact
              title={t('list.loadFailedTitle')}
              error={query.error}
              onRetry={() => void query.refetch()}
            />
          ) : null}

          {query.isLoading ? (
            <div className="flex flex-col gap-3 p-4">
              {Array.from({ length: 6 }).map((_, index) => (
                <div key={index} className="flex flex-col gap-2">
                  <Skeleton className="h-3 w-1/3" />
                  <Skeleton className="h-3 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              ))}
            </div>
          ) : null}

          {!query.isLoading && !query.isError && items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <RiInboxLine
                className="size-10 text-foreground-icon-quaternary"
                aria-hidden
              />
              <p className="text-body-medium text-text-secondary">
                {search.q
                  ? t('list.noMatch')
                  : search.folder === 'inbox'
                    ? t('list.emptyInbox')
                    : search.folder === 'sent'
                      ? t('list.emptySent')
                      : t('list.empty')}
              </p>
              <p className="text-caption-1-regular text-text-tertiary">
                {search.q
                  ? t('list.searchHint')
                  : search.folder === 'inbox'
                    ? t('list.inboxHint')
                    : search.folder === 'sent'
                      ? t('list.sentHint')
                      : t('list.folderHint')}
              </p>
            </div>
          ) : null}

          <ul>
            {items.map(({ item, count }) => (
              <li
                key={item.id}
                className="group relative border-b border-separator-border"
              >
                <button
                  type="button"
                  onClick={() => open(item.id)}
                  onMouseEnter={() => prefetch(item.id)}
                  onFocus={() => prefetch(item.id)}
                  aria-current={selectedId === item.id ? 'true' : undefined}
                  className={cx(
                    'flex w-full cursor-pointer flex-col gap-1 px-4 py-3 text-start transition-colors',
                    'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus-ring',
                    selectedId === item.id
                      ? 'bg-accent-50'
                      : 'hover:bg-background-secondary-hover',
                  )}
                >
                  <span className="flex items-center gap-2 pe-6">
                    <span
                      className={cx(
                        'min-w-0 flex-1 truncate text-body-medium',
                        item.isRead
                          ? 'text-text-secondary'
                          : 'font-semibold text-text-primary',
                      )}
                    >
                      {item.direction === 'outbound'
                        ? t('list.to', {
                            name: item.to[0] ?? t('list.noRecipient'),
                          })
                        : item.fromName || item.fromAddress}
                    </span>
                    <span className="shrink-0 text-caption-1-regular text-text-tertiary">
                      {formatTime(item.receivedAt, i18n.language)}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span
                      className={cx(
                        'min-w-0 flex-1 truncate text-body-regular',
                        item.isRead
                          ? 'text-text-secondary'
                          : 'text-text-primary',
                      )}
                    >
                      {item.subject || t('list.noSubject')}
                    </span>
                    {count > 1 ? (
                      <span
                        className="shrink-0 rounded-full bg-background-tertiary-default px-1.5 text-caption-2-regular text-text-secondary"
                        aria-label={t('list.threadCount', { count })}
                      >
                        {count}
                      </span>
                    ) : null}
                    {item.hasAttachments ? (
                      <RiAttachment2
                        className="size-3.5 shrink-0 text-foreground-icon-quaternary"
                        aria-hidden
                      />
                    ) : null}
                  </span>
                  <span className="line-clamp-1 text-caption-1-regular text-text-tertiary">
                    {item.snippet || t('list.noPreview')}
                  </span>
                </button>

                {/* 星标放在按钮外，避免交互控件嵌套 */}
                <WithTooltip
                  content={
                    item.isStarred
                      ? t('toolbar.removeStar')
                      : t('toolbar.addStar')
                  }
                >
                  <button
                    type="button"
                    aria-label={
                      item.isStarred
                        ? t('toolbar.removeStar')
                        : t('toolbar.addStar')
                    }
                    aria-pressed={item.isStarred}
                    disabled={
                      starMutation.isPending &&
                      starMutation.variables.id === item.id
                    }
                    onClick={() => toggleStar(item.id, item.isStarred)}
                    className="absolute end-1.5 top-2 grid size-6 place-items-center rounded-md text-foreground-icon-tertiary outline-none transition-colors hover:text-accent-600 focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {item.isStarred ? (
                      <RiStarFill
                        className="size-4 text-accent-600"
                        aria-hidden
                      />
                    ) : (
                      <RiStarLine className="size-4" aria-hidden />
                    )}
                  </button>
                </WithTooltip>
              </li>
            ))}
          </ul>

          {query.hasNextPage ? (
            <div className="flex justify-center p-4">
              <Button
                variant="secondary"
                size="small"
                onClick={() => void query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
              >
                {t('list.loadEarlier')}
              </Button>
            </div>
          ) : null}
        </div>
        <ScrollFade progress={progress} />
      </div>
    </section>
  )
}
