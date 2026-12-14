import { useEffect, useMemo, useRef, useState } from 'react'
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
  RiCheckLine,
  RiDeleteBinLine,
  RiFileCopyLine,
  RiInboxLine,
  RiMailLine,
  RiMailSendLine,
  RiRefreshLine,
  RiSearchLine,
  RiSpam2Line,
  RiStarLine,
  RiTimeLine,
  RiMailUnreadLine,
} from '@remixicon/react'

import { Counter } from '#/components/base/badges/counter'
import {
  ComboBox,
  ComboBoxItem,
  ComboBoxSection,
} from '#/components/base/combobox/combobox'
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
  remainingLabel,
  removeMailboxFromCaches,
} from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import type { MailboxView } from '#/server/mail/mailbox'
import { removeMailboxFn } from '#/server/fns/mail'
import { localizeError } from '#/i18n/errors'

import { ComposeModal } from './compose-modal'
import { ComposeContext } from './compose-context'
import type { ComposeOptions } from './compose-context'
import { CreateMailboxModal } from './create-mailbox-modal'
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
  const { t, i18n } = useTranslation(['mail', 'common'])
  const quota = useQuery(quotaQuery)
  const fade = useScrollFade()
  const [deleting, setDeleting] = useState<MailboxView | null>(null)

  const permanent = mailboxes.filter((item) => item.kind === 'permanent')
  const temp = mailboxes.filter((item) => item.kind === 'temp')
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
            label={t(folder.labelKey as never)}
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

          {mailboxes.length > 0 ? (
            <ComboBox
              aria-label={t('selectMailbox')}
              className="mt-3"
              size="small"
              placeholder={t('searchMailbox')}
              leadingIcon={RiSearchLine}
              emptyMessage={t('noMatchingMailbox')}
              selectedKey={search.mailboxId ?? null}
              onSelectionChange={(key) => {
                if (key == null) return
                const item = mailboxes.find((m) => m.id === key)
                if (!item) return
                select({ mailboxId: item.id, messageId: undefined })
              }}
            >
              {permanent.length > 0 ? (
                <ComboBoxSection title={t('permanent')}>
                  {permanent.map((item) =>
                    renderMailboxOption(item, t as never, i18n.language),
                  )}
                </ComboBoxSection>
              ) : null}
              {temp.length > 0 ? (
                <ComboBoxSection title={t('temp')}>
                  {temp.map((item) =>
                    renderMailboxOption(item, t as never, i18n.language),
                  )}
                </ComboBoxSection>
              ) : null}
            </ComboBox>
          ) : null}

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

          <button
            type="button"
            onClick={() => void navigate({ to: '/settings/mailbox' })}
            className="mt-2 w-full rounded-lg px-2.5 py-1.5 text-start text-caption-1-regular text-text-tertiary outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            {t('manageMailboxes')}
          </button>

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

          {hasMore ? (
            <div className="mt-3 flex justify-center">
              <Button
                size="small"
                variant="secondary"
                onClick={onLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? t('loadingMore') : t('loadMoreMailboxes')}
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
    </div>
  )
}

function renderMailboxOption(
  item: MailboxView,
  t: (key: never, options?: never) => string,
  locale: string,
) {
  const expired = item.status === 'expired'
  return (
    <ComboBoxItem key={item.id} id={item.id} textValue={item.address}>
      <span className="min-w-0 flex-1">
        <span
          dir="ltr"
          className={cx(
            'block truncate',
            expired && 'text-text-tertiary line-through',
          )}
        >
          {item.address}
        </span>
        {item.kind === 'temp' ? (
          <span className="flex items-center gap-1 text-caption-1-regular text-text-tertiary">
            {item.retained ? (
              <>
                <RiCheckLine className="size-3 text-accent-600" aria-hidden />
                {t('mail:retained' as never)}
              </>
            ) : (
              <>
                <RiTimeLine className="size-3" aria-hidden />
                {expired
                  ? t('mail:expired' as never)
                  : remainingLabel(item.expiresAt, locale)}
              </>
            )}
          </span>
        ) : null}
      </span>
      {item.unreadCount > 0 ? (
        <Counter color="neutral">{item.unreadCount}</Counter>
      ) : null}
    </ComboBoxItem>
  )
}

export function MailShell({ children }: { children: ReactNode }) {
  const sseConnected = useEventConnection()
  useMailEvents()
  const [composeOpen, setComposeOpen] = useState(false)
  const [composeOptions, setComposeOptions] = useState<ComposeOptions>({})
  const [createOpen, setCreateOpen] = useState(false)

  // 命令面板通过 window 事件唤起，避免把 ComposeContext 提到全局
  useEffect(() => {
    function onCompose() {
      setComposeOptions({})
      setComposeOpen(true)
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
  }, [])

  // 从设置/管理页通过命令面板跳转过来时，事件在挂载前就派发了，
  // 这里消费一次待执行意图。
  useEffect(() => {
    const intent = consumeMailIntent()
    if (intent === 'compose') setComposeOpen(true)
    if (intent === 'create-mailbox') setCreateOpen(true)
  }, [])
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
  const { site } = rootApi.useLoaderData()
  const { session } = rootApi.useRouteContext()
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
        setComposeOptions({})
        setComposeOpen(true)
        return
      }
      if (event.key === '/') {
        event.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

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
              setComposeOptions({})
              setComposeOpen(true)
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
        <ComposeContext.Provider
          value={{
            openCompose: (options) => {
              setComposeOptions(options ?? {})
              setComposeOpen(true)
            },
          }}
        >
          {children}
        </ComposeContext.Provider>
      </AppShell>

      <ComposeModal
        isOpen={composeOpen}
        onOpenChange={setComposeOpen}
        mailboxes={mailboxes}
        allowTempSend={site.allowTempSend}
        defaultFromId={composeOptions.fromMailboxId}
        defaultTo={composeOptions.to}
        defaultCc={composeOptions.cc}
        defaultSubject={composeOptions.subject}
        defaultText={composeOptions.text}
        defaultInReplyTo={composeOptions.inReplyTo}
        draftOwnerId={session?.id}
      />
      <CreateMailboxModal isOpen={createOpen} onOpenChange={setCreateOpen} />
    </>
  )
}
