import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  RiAddLine,
  RiArchiveLine,
  RiDeleteBinLine,
  RiFileCopyLine,
  RiInboxLine,
  RiMailLine,
  RiMailSendLine,
  RiRefreshLine,
  RiSearchLine,
  RiSpam2Line,
  RiStarLine,
  RiMailUnreadLine,
} from '@remixicon/react'

import { Counter } from '#/components/base/badges/counter'
import { cx } from '#/utils/cx'
import { Button } from '#/components/base/buttons/button'
import { IconButton } from '#/components/base/buttons/icon-button'
import { Input } from '#/components/base/input/input'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { ThemeToggle } from '#/components/application/theme/theme-toggle'
import { ErrorState } from '#/components/application/errors/error-state'
import { toast } from '#/components/base/toast/toast'
import { AppShell } from '#/components/shell/app-shell'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'
import {
  SidebarAccount,
  SidebarNav,
  SidebarNavButton,
} from '#/components/shell/sidebar'
import {
  mailboxesInfiniteQuery,
  quotaQuery,
  removeMailboxFromCaches,
} from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import type { MailboxView } from '#/server/mail/mailbox'
import { removeMailboxFn } from '#/server/fns/mail'
import { localizeError } from '#/i18n/errors'

import { ComposeWindow } from './compose-window'
import type { ComposeSeed } from './compose/compose-types'
import { loadLatestComposeDraft } from './compose/draft-store'
import { ComposeContext } from './compose-context'
import type { ComposeOptions } from './compose-context'
import { CreateMailboxModal } from './create-mailbox-modal'
import { MailboxPalette } from './mailbox-palette'
import { useEventConnection } from '#/lib/events'
import {
  consumeMailIntent,
  CREATE_MAILBOX_EVENT,
  OPEN_COMPOSE_EVENT,
} from '#/lib/ui-events'
import { useMailEvents } from '#/hooks/use-mail-events'

import { requestMailRefresh } from './refresh-bus'

const mailRoute = getRouteApi('/mail')
const rootApi = getRouteApi('__root__')

interface ComposeSession {
  id: string
  seed: ComposeSeed
  minimized: boolean
  fullscreen: boolean
}

const FOLDERS = [
  { key: 'inbox', labelKey: 'folders.inbox', icon: RiInboxLine },
  { key: 'starred', labelKey: 'folders.starred', icon: RiStarLine },
  { key: 'unread', labelKey: 'folders.unread', icon: RiMailUnreadLine },
  { key: 'sent', labelKey: 'folders.sent', icon: RiMailSendLine },
  { key: 'archive', labelKey: 'folders.archive', icon: RiArchiveLine },
  { key: 'spam', labelKey: 'folders.spam', icon: RiSpam2Line },
  { key: 'trash', labelKey: 'folders.trash', icon: RiDeleteBinLine },
] as const

function RailContent({
  mailboxes,
  loading,
  error,
  onRetry,
  onCompose,
  onCreate,
  onNavigate,
  hasMore,
  loadingMore,
  onLoadMore,
}: {
  mailboxes: MailboxView[]
  loading: boolean
  error: unknown
  onRetry: () => void
  onCompose: () => void
  onCreate: () => void
  onNavigate?: () => void
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
}) {
  const search = mailRoute.useSearch()
  const navigate = useNavigate({ from: '/mail' })
  const queryClient = useQueryClient()
  const { t } = useTranslation(['mail', 'common'])
  const quota = useQuery(quotaQuery)
  const fade = useScrollFade()
  const [deleting, setDeleting] = useState<MailboxView | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)

  const selected = search.mailboxId
    ? mailboxes.find((item) => item.id === search.mailboxId)
    : undefined
  // 选中单个邮箱时，收件箱徽标显示该邮箱的未读，而不是全局总和
  const totalUnread = selected
    ? selected.unreadCount
    : mailboxes.reduce((sum, item) => sum + item.unreadCount, 0)

  function select(patch: Record<string, unknown>) {
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })
    onNavigate?.()
  }

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address)
      toast.success(t('addressCopied'))
    } catch {
      toast.error(t('common:actions.copyFailed'))
    }
  }

  async function remove() {
    if (!deleting) return
    const result = await removeMailboxFn({ data: { id: deleting.id } })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('mailboxDeleted'))
    if (search.mailboxId === deleting.id) {
      select({ mailboxId: undefined, messageId: undefined })
    }
    removeMailboxFromCaches(queryClient, deleting.id)
    setDeleting(null)
    void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
    // 当前列表可能包含该邮箱的邮件，刷新首页把它们去掉
    requestMailRefresh()
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <SidebarAccount />

      <Button className="w-full" leadingIcon={RiAddLine} onClick={onCompose}>
        {t('composeAction')}
      </Button>

      <SidebarNav>
        {FOLDERS.map((folder) => (
          <SidebarNavButton
            key={folder.key}
            icon={folder.icon}
            label={t(folder.labelKey)}
            active={search.folder === folder.key}
            onClick={() => select({ folder: folder.key, messageId: undefined })}
            trailing={
              folder.key === 'inbox' && totalUnread > 0 ? (
                <Counter color="primary">{totalUnread}</Counter>
              ) : null
            }
          />
        ))}
      </SidebarNav>

      <div className="mb-1 flex items-center justify-between px-1">
        <span className="text-caption-1-semibold text-text-tertiary">
          {t('myMailboxes')}
        </span>
        <IconButton
          size="small"
          icon={RiAddLine}
          aria-label={t('newMailbox')}
          onClick={onCreate}
        />
      </div>

      <div className="relative min-h-0 flex-1">
        <div onScroll={fade.onScroll} className="h-full overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-6">
              <Spinner className="size-5" />
            </div>
          ) : null}

          {error ? (
            <ErrorState
              compact
              error={error}
              onRetry={onRetry}
              className="px-1"
            />
          ) : null}

          <button
            type="button"
            onClick={() =>
              select({ mailboxId: undefined, messageId: undefined })
            }
            className={cx(
              'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-body-regular outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
              !search.mailboxId
                ? 'bg-background-tertiary-default font-medium text-text-primary'
                : 'text-text-secondary hover:bg-background-secondary-hover',
            )}
          >
            <RiMailLine className="size-4 shrink-0" aria-hidden />
            <span className="flex-1 truncate">{t('allMailboxes')}</span>
          </button>

          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setPaletteOpen(true)}
            className="mt-2 flex h-8 w-full items-center gap-2 rounded-2lg bg-background-tertiary-default px-2 py-1.5 text-start outline-none transition-colors hover:ring-2 hover:ring-inset hover:ring-border-button-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus-ring"
          >
            <RiSearchLine
              className="size-4 shrink-0 text-foreground-icon-tertiary"
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate text-body-regular text-text-tertiary">
              {t('searchMailbox')}
            </span>
          </button>

          {selected ? (
            <div className="mt-2 flex items-center justify-between gap-2 px-1">
              <span
                className="truncate text-caption-1-regular text-text-tertiary"
                dir="ltr"
              >
                {selected.address}
              </span>
              <div className="flex shrink-0 items-center">
                <IconButton
                  size="small"
                  icon={RiFileCopyLine}
                  aria-label={t('copyAddress')}
                  onClick={() => void copy(selected.address)}
                />
                <IconButton
                  size="small"
                  icon={RiDeleteBinLine}
                  aria-label={t('deleteMailbox')}
                  onClick={() => setDeleting(selected)}
                />
              </div>
            </div>
          ) : null}

          {!loading && !error && mailboxes.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-border-button-default p-4 text-center">
              <p className="text-caption-1-regular text-text-tertiary">
                {t('noMailboxes')}
              </p>
              <Button
                size="small"
                variant="secondary"
                className="mt-2"
                onClick={onCreate}
              >
                {t('newMailbox')}
              </Button>
            </div>
          ) : null}
        </div>
        <ScrollFade
          progress={fade.progress}
          surfaceClassName="from-background-secondary-default"
        />
      </div>

      <div className="rounded-xl border border-separator-border bg-background-primary-default p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-caption-1-regular text-text-tertiary">
            {t('todaySent')}
            {quota.data?.level ? ` · ${quota.data.level.name}` : ''}
          </span>
          <span className="shrink-0 text-caption-1-semibold text-text-primary">
            {quota.data ? `${quota.data.sent}/${quota.data.limit}` : '—'}
          </span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-background-tertiary-default">
          <div
            className="h-full rounded-full bg-accent-600 transition-[width]"
            style={{
              width: `${
                quota.data && quota.data.limit > 0
                  ? Math.min(100, (quota.data.sent / quota.data.limit) * 100)
                  : 0
              }%`,
            }}
          />
        </div>
        {/* The theme control is a fixed-width segmented switch, not the
            full-row "Dark mode" switch: paired with the remaining count in
            one row, the labelled switch squeezed the count onto two lines. */}
        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-separator-border pt-2.5">
          <span className="whitespace-nowrap text-caption-1-regular text-text-tertiary">
            {quota.data
              ? t('remainingToday', { count: quota.data.remaining })
              : quota.isError
                ? t('quotaFailed')
                : t('quotaLoading')}
          </span>
          <ThemeToggle appearance="segmented" size="small" />
        </div>
        {quota.data &&
        quota.data.remaining <= 0 &&
        quota.data.upgradePaths.length > 0 ? (
          <p className="mt-2 rounded-lg bg-background-tertiary-default px-2 py-1.5 text-caption-1-regular text-text-secondary">
            {t('quotaExhausted', {
              level: quota.data.upgradePaths[0]?.name,
            })}
          </p>
        ) : null}
      </div>

      <AlertDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('deleteMailboxTitle')}
        description={
          deleting
            ? t('deleteMailboxConfirm', { address: deleting.address })
            : ''
        }
        confirmLabel={t('common:actions.delete')}
        cancelLabel={t('common:actions.cancel')}
        pendingLabel={t('common:actions.deleting')}
        onConfirm={remove}
      />

      <MailboxPalette
        isOpen={paletteOpen}
        onOpenChange={setPaletteOpen}
        mailboxes={mailboxes}
        selectedId={search.mailboxId}
        loading={loading}
        error={error}
        onRetry={onRetry}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        onSelect={(item) =>
          select({ mailboxId: item.id, messageId: undefined })
        }
        onManage={() => {
          void navigate({ to: '/settings/mailbox' })
          onNavigate?.()
        }}
      />
    </div>
  )
}

export function MailShell({ children }: { children: ReactNode }) {
  const sseConnected = useEventConnection()
  useMailEvents()
  const { site } = rootApi.useLoaderData()
  const { session } = rootApi.useRouteContext()
  const ownerId = session?.id
  const [composeSessions, setComposeSessions] = useState<ComposeSession[]>([])
  const composeSessionsRef = useRef<ComposeSession[]>([])
  const [createOpen, setCreateOpen] = useState(false)

  const openCompose = useCallback(
    (options?: ComposeOptions) => {
      const value = options ?? {}
      const current = composeSessionsRef.current
      const prefilled = Boolean(
        value.to || value.cc || value.subject || value.text || value.inReplyTo,
      )
      let id: string = crypto.randomUUID()
      let seed: ComposeSeed

      if (prefilled) {
        seed = {
          fromId: value.fromMailboxId,
          to: value.to,
          cc: value.cc,
          subject: value.subject,
          text: value.text,
          inReplyTo: value.inReplyTo,
        }
      } else {
        const draft = loadLatestComposeDraft(
          ownerId,
          new Set(current.map((item) => item.id)),
        )
        if (draft) {
          id = draft.id
          seed = {
            restored: true,
            fromId: draft.fromId ?? value.fromMailboxId,
            to: draft.to,
            cc: draft.cc,
            bcc: draft.bcc,
            subject: draft.subject,
            text: draft.text,
            mode: draft.mode,
            inReplyTo: draft.inReplyTo,
          }
        } else {
          seed = { fromId: value.fromMailboxId }
        }
      }

      const next = [
        ...current.map((item) => ({
          ...item,
          minimized: true,
          fullscreen: false,
        })),
        { id, seed, minimized: false, fullscreen: false },
      ]
      composeSessionsRef.current = next
      setComposeSessions(next)
    },
    [ownerId],
  )

  function commitSessions(next: ComposeSession[]) {
    composeSessionsRef.current = next
    setComposeSessions(next)
  }

  function minimizeSession(id: string) {
    commitSessions(
      composeSessionsRef.current.map((item) =>
        item.id === id ? { ...item, minimized: true, fullscreen: false } : item,
      ),
    )
  }

  function restoreSession(id: string) {
    // 同一时间只展开一个：展开目标，其余最小化
    commitSessions(
      composeSessionsRef.current.map((item) => ({
        ...item,
        minimized: item.id !== id,
        fullscreen: false,
      })),
    )
  }

  function toggleFullscreenSession(id: string) {
    const target = composeSessionsRef.current.find((item) => item.id === id)
    if (!target) return
    const nextFullscreen = !target.fullscreen
    commitSessions(
      composeSessionsRef.current.map((item) =>
        item.id === id
          ? { ...item, minimized: false, fullscreen: nextFullscreen }
          : { ...item, minimized: true, fullscreen: false },
      ),
    )
  }

  function closeSession(id: string) {
    commitSessions(composeSessionsRef.current.filter((item) => item.id !== id))
  }

  // 命令面板通过 window 事件唤起，避免把 ComposeContext 提到全局
  useEffect(() => {
    function onCompose() {
      openCompose()
    }
    function onCreate() {
      setCreateOpen(true)
    }
    window.addEventListener(OPEN_COMPOSE_EVENT, onCompose)
    window.addEventListener(CREATE_MAILBOX_EVENT, onCreate)
    return () => {
      window.removeEventListener(OPEN_COMPOSE_EVENT, onCompose)
      window.removeEventListener(CREATE_MAILBOX_EVENT, onCreate)
    }
  }, [openCompose])

  // 从设置/管理页通过命令面板跳转过来时，事件在挂载前就派发了，
  // 这里消费一次待执行意图。
  useEffect(() => {
    const intent = consumeMailIntent()
    if (intent === 'compose') openCompose()
    if (intent === 'create-mailbox') setCreateOpen(true)
  }, [openCompose])
  const [q, setQ] = useState('')
  const search = mailRoute.useSearch()
  const navigate = useNavigate({ from: '/mail' })
  const queryClient = useQueryClient()
  const mailboxQuery = useInfiniteQuery({
    ...mailboxesInfiniteQuery(),
    // SSE 正常时把轮询降为安全网；断线后自动恢复 60s
    refetchInterval: sseConnected ? 120_000 : 60_000,
  })
  const mailboxes = useMemo(() => {
    const seen = new Set<string>()
    const result: MailboxView[] = []
    for (const page of mailboxQuery.data?.pages ?? []) {
      for (const item of page) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        result.push(item)
      }
    }
    return result
  }, [mailboxQuery.data])
  const { t } = useTranslation('mail')
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setQ(search.q ?? '')
  }, [search.q])

  useEffect(() => {
    const timer = setTimeout(() => {
      if ((search.q ?? '') === q) return
      void navigate({
        search: (prev) => ({ ...prev, q: q || undefined }),
        replace: true,
      })
    }, 350)
    return () => clearTimeout(timer)
  }, [q, search.q, navigate])

  // 文档里承诺的快捷键：c 写信、/ 聚焦搜索
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) {
        return
      }
      // 任意弹窗打开时不再触发全局快捷键，否则会在对话框后面又开一个写信
      // 或把焦点移到遮罩后的搜索框。
      if (target?.closest('[role="dialog"]')) return
      if (event.key === 'c') {
        event.preventDefault()
        openCompose()
        return
      }
      if (event.key === '/') {
        event.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openCompose])

  // 未读数靠 60s 轮询更新，但轮询在隐藏标签页暂停、聚焦刷新又全局关闭，
  // 切回来必须主动补一次，否则要盯着旧徽标等半分钟。
  useEffect(() => {
    let last = 0
    function onVisibilityChange() {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - last < 5_000) return
      last = now
      void mailboxQuery.refetch()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [mailboxQuery.refetch])

  function refresh() {
    void mailboxQuery.refetch()
    void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
    // 只刷新列表首页，不再走 navigate 触发全量 loader 重跑
    requestMailRefresh()
  }

  const fullscreenSession = composeSessions.find((item) => item.fullscreen)
  const newestFirst = [...composeSessions].reverse()
  const expandedSession = newestFirst.find((item) => !item.minimized)
  const minimizedSessions = newestFirst.filter((item) => item.minimized)
  // 全屏时其他窗口仍然挂载，只是用 display:none 藏起来，避免状态与未落盘草稿丢失
  const orderedComposeSessions = expandedSession
    ? [expandedSession, ...minimizedSessions]
    : minimizedSessions

  return (
    <>
      <AppShell
        fixed
        navLabel={t('navLabel')}
        header={
          <>
            <div className="min-w-0 flex-1">
              <Input
                ref={searchRef}
                aria-label={t('searchMail')}
                placeholder={t('searchPlaceholder')}
                leadingIcon={RiSearchLine}
                value={q}
                onChange={setQ}
                className="max-w-[520px]"
              />
            </div>
            <span className="hidden text-body-medium text-text-secondary md:block">
              {site.siteName}
            </span>
            <IconButton
              size="small"
              icon={RiRefreshLine}
              aria-label={t('refresh')}
              onClick={refresh}
            />
          </>
        }
        sidebar={(closeNav) => (
          <RailContent
            mailboxes={mailboxes}
            loading={mailboxQuery.isLoading}
            error={mailboxQuery.isError ? mailboxQuery.error : null}
            onRetry={() => void mailboxQuery.refetch()}
            hasMore={Boolean(mailboxQuery.hasNextPage)}
            loadingMore={mailboxQuery.isFetchingNextPage}
            onLoadMore={() => void mailboxQuery.fetchNextPage()}
            onCompose={() => {
              openCompose()
              closeNav()
            }}
            onCreate={() => {
              setCreateOpen(true)
              closeNav()
            }}
            onNavigate={closeNav}
          />
        )}
      >
        <ComposeContext.Provider value={{ openCompose }}>
          {children}
        </ComposeContext.Provider>
      </AppShell>

      {orderedComposeSessions.length > 0 ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex h-dvh flex-col-reverse items-end gap-3 p-2 sm:p-4">
          {orderedComposeSessions.map((item) => {
            const shown = !fullscreenSession || item.fullscreen
            return (
              <div key={item.id} className={shown ? 'contents' : 'hidden'}>
                <ComposeWindow
                  sessionId={item.id}
                  ownerId={ownerId}
                  seed={item.seed}
                  mailboxes={mailboxes}
                  allowTempSend={site.allowTempSend}
                  minimized={item.minimized}
                  fullscreen={item.fullscreen}
                  onMinimize={() => minimizeSession(item.id)}
                  onRestore={() => restoreSession(item.id)}
                  onToggleFullscreen={() => toggleFullscreenSession(item.id)}
                  onClose={() => closeSession(item.id)}
                />
              </div>
            )
          })}
        </div>
      ) : null}
      <CreateMailboxModal isOpen={createOpen} onOpenChange={setCreateOpen} />
    </>
  )
}
