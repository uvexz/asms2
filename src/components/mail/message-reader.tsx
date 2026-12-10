import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import {
  RiArchiveLine,
  RiArrowLeftLine,
  RiAttachment2,
  RiCornerUpLeftLine,
  RiDeleteBinLine,
  RiForbidLine,
  RiInboxLine,
  RiMailOpenLine,
  RiMailUnreadLine,
  RiSpam2Line,
  RiStarFill,
  RiStarLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { IconButton } from '#/components/base/buttons/icon-button'
import { Chip } from '#/components/base/badges/chip'
import { Divider } from '#/components/base/divider/divider'
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import {
  formatBytes,
  formatDateTime,
  messageQuery,
  threadQuery,
  noteMessageWrite,
  patchMessageCaches,
  removeMessageFromCaches,
  setMailboxUnread,
  unwrap,
} from '#/lib/api'
import { splitMailboxAddress } from '#/lib/email-address'
import { queryKeys } from '#/lib/query-keys'
import { cx } from '#/utils/cx'
import { blockMessageSenderFn, updateMessageFn } from '#/server/fns/mail'
import type { MailboxView } from '#/server/mail/mailbox'
import { ErrorState } from '#/components/application/errors/error-state'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'

import { useCompose } from './compose-context'

function buildSrcDoc(html: string, allowRemoteImages: boolean) {
  const imgSrc = allowRemoteImages
    ? "'self' https: http: data: cid:"
    : 'data: cid:'
  return `<!doctype html><html><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imgSrc}; style-src 'unsafe-inline'; font-src data:;" />
<base target="_blank" />
<style>
  html,body{margin:0;padding:16px;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#1f2937;background:#fff;word-break:break-word;}
  img{max-width:100%;height:auto;} table{max-width:100%;border-collapse:collapse;}
  a{color:#185fa5;} blockquote{margin:0;padding-left:12px;border-left:3px solid #e5e7eb;color:#4b5563;}
  pre{white-space:pre-wrap;word-break:break-word;}
</style></head><body>${html}</body></html>`
}

const rootApi = getRouteApi('__root__')

export function MessageReader({
  messageId,
  mailboxes,
}: {
  messageId: string
  mailboxes: MailboxView[]
}) {
  const navigate = useNavigate({ from: '/mail' })
  const queryClient = useQueryClient()
  const { openCompose } = useCompose()
  const { site } = rootApi.useLoaderData()
  const [allowImages, setAllowImages] = useState(false)
  const [blockOpen, setBlockOpen] = useState(false)
  const { progress, onScroll, reset } = useScrollFade()
  const markUnreadId = useRef<string | null>(null)
  const autoReadId = useRef<string | null>(null)

  useEffect(() => {
    // 换邮件必须重置：上一封放行过的远程图片不能延续到下一封（隐私）
    setAllowImages(false)
    setBlockOpen(false)
    markUnreadId.current = null
    autoReadId.current = null
    reset()
  }, [messageId, reset])

  const query = useQuery(messageQuery(messageId))
  const thread = useQuery(threadQuery(messageId))

  const message = query.data

  const {
    mutate: runUpdate,
    mutateAsync: runUpdateAsync,
    isPending: updating,
  } = useMutation({
    mutationFn: async (input: {
      id: string
      isRead?: boolean
      isStarred?: boolean
      folder?: 'inbox' | 'sent' | 'trash' | 'spam' | 'archive'
    }) => unwrap(await updateMessageFn({ data: input })),
    onMutate: (input) => {
      noteMessageWrite(input.id)
      if (typeof input.isRead === 'boolean') {
        patchMessageCaches(queryClient, input.id, { isRead: input.isRead })
      }
      if (typeof input.isStarred === 'boolean') {
        patchMessageCaches(queryClient, input.id, {
          isStarred: input.isStarred,
        })
      }
    },
    onError: (error: Error, input) => {
      patchMessageCaches(queryClient, input.id, {
        ...(typeof input.isRead === 'boolean' ? { isRead: !input.isRead } : {}),
        ...(typeof input.isStarred === 'boolean'
          ? { isStarred: !input.isStarred }
          : {}),
      })
      toast.error(error.message)
    },
    onSuccess: (data) => {
      // 服务端算的是该邮箱的绝对未读数：连点、重试、跨端都不会把计数越加越多
      if (data.unreadCount !== null) {
        setMailboxUnread(queryClient, data.mailboxId, data.unreadCount)
      }
    },
  })

  useEffect(() => {
    if (!message || message.isRead) return
    if (autoReadId.current === message.id) return
    if (markUnreadId.current === message.id) return
    // 打开即已读；失败由 onError 回滚，不在同一个 id 上反复重试
    autoReadId.current = message.id
    runUpdate({ id: message.id, isRead: true })
  }, [message, runUpdate])

  const { mutateAsync: runBlock, isPending: blocking } = useMutation({
    mutationFn: async (input: {
      messageId: string
      kind: 'address' | 'domain'
    }) => unwrap(await blockMessageSenderFn({ data: input })),
  })

  const srcDoc = useMemo(
    () => (message?.html ? buildSrcDoc(message.html, allowImages) : ''),
    [message?.html, allowImages],
  )

  if (query.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner className="size-6" />
      </div>
    )
  }

  if (query.isError) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <ErrorState
          error={query.error}
          title="邮件加载失败"
          onRetry={() => void query.refetch()}
        />
      </div>
    )
  }

  if (!message) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-body-regular text-text-tertiary">
        该邮件不存在或已被删除
      </div>
    )
  }

  const fromMailbox = mailboxes.find((item) => item.id === message.mailboxId)
  const canReply = Boolean(
    fromMailbox && (fromMailbox.kind === 'permanent' || site.allowTempSend),
  )
  const replyDisabledHint =
    !canReply && fromMailbox?.kind === 'temp' && !site.allowTempSend
      ? '临时邮箱默认仅支持收信，暂不支持回复'
      : undefined
  const senderDomain = splitMailboxAddress(message.fromAddress).domain

  async function act(
    action: 'trash' | 'unread' | 'star' | 'archive' | 'spam' | 'inbox',
  ) {
    if (!message || updating) return

    try {
      if (action === 'trash') {
        await runUpdateAsync({ id: message.id, folder: 'trash' })
        removeMessageFromCaches(queryClient, message.id)
        // 使回收站列表失效，确保切到回收站时能看到新移入的邮件
        void queryClient.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === queryKeys.messages.all[0] &&
            (q.queryKey[1] as { folder?: string } | undefined)?.folder ===
              'trash',
        })
        toast.success('已移入回收站')
        void navigate({ to: '/mail', search: (prev) => ({ ...prev }) })
        return
      }

      if (action === 'unread') {
        markUnreadId.current = message.id
        await runUpdateAsync({ id: message.id, isRead: false })
        return
      }

      if (action === 'archive' || action === 'spam' || action === 'inbox') {
        await runUpdateAsync({ id: message.id, folder: action })
        removeMessageFromCaches(queryClient, message.id)
        // 使目标文件夹失效，避免缓存期内进入目标文件夹出现假性丢信
        void queryClient.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === queryKeys.messages.all[0] &&
            (q.queryKey[1] as { folder?: string } | undefined)?.folder ===
              action,
        })
        toast.success(
          action === 'archive'
            ? '已移入归档'
            : action === 'spam'
              ? '已标记为垃圾邮件'
              : '已移回收件箱',
        )
        if (action === 'inbox') {
          void navigate({
            to: '/mail',
            search: (prev) => ({ ...prev, folder: 'inbox' }),
          })
        }
        return
      }

      await runUpdateAsync({ id: message.id, isStarred: !message.isStarred })
    } catch {
      // onError 已经回滚缓存并提示
    }
  }

  async function blockSender(kind: 'address' | 'domain') {
    if (!message || blocking) return
    try {
      const result = await runBlock({ messageId: message.id, kind })
      // 存量邮件已移入回收站，当前这封可能也在其中：先从缓存摘掉再回列表
      removeMessageFromCaches(queryClient, message.id)
      void queryClient.invalidateQueries({
        predicate: (q) =>
          q.queryKey[0] === queryKeys.messages.all[0] &&
          (q.queryKey[1] as { folder?: string } | undefined)?.folder ===
            'trash',
      })
      // 侧栏未读数按邮箱聚合，批量移动后没法本地推算，只能整体重取
      void queryClient.invalidateQueries({ queryKey: queryKeys.mailboxes })
      setBlockOpen(false)
      toast.success(
        result.trashedCount > 0
          ? `已拉黑 ${result.entry.value}，${result.trashedCount} 封邮件移入回收站`
          : `已拉黑 ${result.entry.value}`,
      )
      void navigate({ to: '/mail', search: (prev) => ({ ...prev }) })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : '拉黑失败，请稍后重试',
      )
    }
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-background-primary-default">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-separator-border px-3">
        <IconButton
          className="md:hidden"
          size="small"
          icon={RiArrowLeftLine}
          aria-label="返回列表"
          onClick={() =>
            void navigate({ to: '/mail', search: (prev) => ({ ...prev }) })
          }
        />
        {/* 发件箱里的邮件没有「回复」语义：回复会把自己变成收件人 */}
        {message.direction === 'inbound' ? (
          <IconButton
            size="small"
            icon={RiCornerUpLeftLine}
            aria-label="回复"
            title={replyDisabledHint}
            disabled={!canReply}
            onClick={() => {
              if (!canReply || !fromMailbox) return
              openCompose({
                fromMailboxId: fromMailbox.id,
                to: message.fromAddress,
                inReplyTo: message.id,
                subject: message.subject?.startsWith('Re:')
                  ? message.subject
                  : `Re: ${message.subject ?? ''}`,
              })
            }}
          />
        ) : null}
        <IconButton
          size="small"
          icon={message.isStarred ? RiStarFill : RiStarLine}
          aria-label={message.isStarred ? '取消星标' : '加星标'}
          disabled={updating}
          onClick={() => void act('star')}
        />
        <IconButton
          size="small"
          icon={message.folder === 'archive' ? RiInboxLine : RiArchiveLine}
          aria-label={message.folder === 'archive' ? '移回收件箱' : '移入归档'}
          disabled={updating}
          onClick={() =>
            void act(message.folder === 'archive' ? 'inbox' : 'archive')
          }
        />
        <IconButton
          size="small"
          icon={message.folder === 'spam' ? RiInboxLine : RiSpam2Line}
          aria-label={message.folder === 'spam' ? '移回收件箱' : '标记垃圾邮件'}
          disabled={updating}
          onClick={() => void act(message.folder === 'spam' ? 'inbox' : 'spam')}
        />
        {/* 发件箱里的邮件没有可拉黑的发件人：from 是自己的邮箱 */}
        {message.direction === 'inbound' ? (
          <IconButton
            size="small"
            icon={RiForbidLine}
            aria-label="拉黑发件人"
            title="拉黑发件地址或发件域名"
            disabled={blocking}
            onClick={() => setBlockOpen(true)}
          />
        ) : null}
        <IconButton
          size="small"
          icon={RiMailUnreadLine}
          aria-label="标记未读"
          disabled={updating}
          onClick={() => void act('unread')}
        />
        <IconButton
          size="small"
          icon={RiDeleteBinLine}
          aria-label="移入回收站"
          disabled={updating}
          onClick={() => void act('trash')}
        />
        <div className="flex-1" />
        <span className="hidden text-caption-1-regular text-text-tertiary md:block">
          {formatDateTime(message.receivedAt)}
        </span>
      </header>

      <div className="relative min-h-0 flex-1">
        <div onScroll={onScroll} className="h-full overflow-y-auto">
          <div className="flex flex-col gap-4 p-5 lg:p-8">
            <div className="flex flex-col gap-1">
              <h1 className="text-title-3-semibold text-text-primary">
                {message.subject || '(无主题)'}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption-1-regular text-text-tertiary">
                <span className="text-body-medium text-text-secondary">
                  {message.fromName || message.fromAddress}
                </span>
                <span>&lt;{message.fromAddress}&gt;</span>
                {message.to.length > 0 ? (
                  <span>发给 {message.to.join(', ')}</span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Chip color="neutral">{message.mailboxAddress}</Chip>
                <Chip color="blue">
                  {message.direction === 'inbound' ? '收件' : '发件'}
                </Chip>
                {message.attachments.length > 0 ? (
                  <Chip color="gray">{message.attachments.length} 个附件</Chip>
                ) : null}
              </div>
            </div>

            {thread.data && thread.data.length > 1 ? (
              <div className="flex flex-col gap-1 rounded-xl border border-separator-border p-2">
                <p className="px-2 text-caption-1-regular text-text-tertiary">
                  本会话共 {thread.data.length} 封
                </p>
                {thread.data.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={item.id === messageId}
                    aria-current={item.id === messageId ? 'true' : undefined}
                    onClick={() =>
                      void navigate({
                        to: '/mail/$messageId',
                        params: { messageId: item.id },
                        search: (prev) => ({ ...prev }),
                      })
                    }
                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-start text-caption-1-regular hover:bg-background-tertiary-default disabled:bg-background-tertiary-default"
                  >
                    <span
                      className={cx(
                        'shrink-0',
                        item.isRead
                          ? 'text-text-secondary'
                          : 'text-text-primary',
                      )}
                    >
                      {item.direction === 'outbound'
                        ? '我'
                        : item.fromName || item.fromAddress}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-text-tertiary">
                      {item.snippet}
                    </span>
                    <span className="shrink-0 text-text-tertiary">
                      {new Date(item.receivedAt).toLocaleString()}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}

            <Divider />

            {message.attachments.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {message.attachments.map((file) => {
                  const inner = (
                    <>
                      <RiAttachment2 className="size-4" aria-hidden />
                      {file.filename}
                      <span className="text-text-tertiary">
                        {formatBytes(file.size)}
                      </span>
                    </>
                  )
                  const cls =
                    'inline-flex items-center gap-2 rounded-lg border border-border-button-default px-3 py-2 text-caption-1-regular text-text-secondary'
                  return message.attachmentDownload ? (
                    <a
                      key={file.id}
                      href={`/api/attachments/${encodeURIComponent(file.id)}`}
                      rel="noreferrer"
                      title="下载附件"
                      className={cx(
                        cls,
                        'hover:bg-background-tertiary-default',
                      )}
                    >
                      {inner}
                    </a>
                  ) : (
                    <span
                      key={file.id}
                      title="管理员未开启附件下载，仅展示附件名与大小"
                      className={cls}
                    >
                      {inner}
                    </span>
                  )
                })}
              </div>
            ) : null}

            {message.html ? (
              <div className="overflow-hidden rounded-xl border border-separator-border">
                {!allowImages ? (
                  <div className="flex items-center justify-between gap-3 border-b border-separator-border bg-background-tertiary-default px-4 py-2">
                    <span className="text-caption-1-regular text-text-secondary">
                      为防止追踪你的阅读行为，邮件中的外部图片已默认隐藏
                    </span>
                    <Button
                      size="small"
                      variant="ghost"
                      onClick={() => setAllowImages(true)}
                    >
                      显示图片
                    </Button>
                  </div>
                ) : null}
                <iframe
                  title="邮件正文"
                  // allow-scripts 故意不给：邮件内容无法执行脚本。
                  // allow-popups-to-escape-sandbox 必须给：否则用户点链接打开的新标签页
                  // 会继承沙箱标志（等于未授予 allow-scripts），目标站点 JS 被禁用，
                  // 登录/支付类页面直接白屏（审计 H1）。逃逸后的弹窗是独立顶层上下文，
                  // 邮件内容无法控制它；链接已强制 rel="noopener noreferrer nofollow"。
                  sandbox="allow-popups allow-popups-to-escape-sandbox"
                  referrerPolicy="no-referrer"
                  srcDoc={srcDoc}
                  // 故意用 bg-white 而不是语义 token：srcDoc 里的邮件画布固定是 #fff，
                  // 换成会随暗色模式翻转的 token 会在加载瞬间露出与正文不一致的底色。
                  className="h-[60vh] w-full bg-white"
                />
              </div>
            ) : (
              <pre className="whitespace-pre-wrap break-words text-body-regular text-text-primary">
                {message.text || '（无正文）'}
              </pre>
            )}

            {message.direction === 'inbound' ? (
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button
                  variant="secondary"
                  leadingIcon={RiCornerUpLeftLine}
                  title={replyDisabledHint}
                  disabled={!canReply}
                  onClick={() => {
                    if (!canReply || !fromMailbox) return
                    openCompose({
                      fromMailboxId: fromMailbox.id,
                      to: message.fromAddress,
                      subject: message.subject?.startsWith('Re:')
                        ? message.subject
                        : `Re: ${message.subject ?? ''}`,
                    })
                  }}
                >
                  回复
                </Button>
                {replyDisabledHint ? (
                  <span className="text-caption-1-regular text-text-tertiary">
                    {replyDisabledHint}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        <ScrollFade progress={progress} />
      </div>

      <Modal isOpen={blockOpen} onOpenChange={setBlockOpen} size="sm">
        {(renderProps) => (
          <>
            <ModalHeader
              title="拉黑发件人"
              description="拉黑后，来自该地址或域名的新邮件会被直接丢弃，不进入任何文件夹；已有的邮件会移入回收站，可在回收站里恢复。"
              icon={RiForbidLine}
            />
            <ModalBody className="flex flex-col gap-2">
              <Button
                variant="secondary"
                className="justify-start"
                disabled={blocking}
                onClick={() => void blockSender('address')}
              >
                拉黑发件地址 {message.fromAddress}
              </Button>
              {senderDomain ? (
                <Button
                  variant="secondary"
                  className="justify-start"
                  disabled={blocking}
                  onClick={() => void blockSender('domain')}
                >
                  拉黑发件域名 @{senderDomain}
                </Button>
              ) : null}
            </ModalBody>
            <ModalFooter>
              <Button
                variant="secondary"
                disabled={blocking}
                onClick={renderProps.close}
              >
                取消
              </Button>
            </ModalFooter>
          </>
        )}
      </Modal>
    </section>
  )
}

export function ReaderPlaceholder() {
  return (
    <section className="hidden min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-background-secondary-default p-8 text-center md:flex">
      <RiMailOpenLine
        className="size-12 text-foreground-icon-quaternary"
        aria-hidden
      />
      <p className="text-body-medium text-text-secondary">
        选择一封邮件开始阅读
      </p>
      <p className="max-w-xs text-caption-1-regular text-text-tertiary">
        当前默认展示全部邮箱的邮件，你也可以在左侧边栏切换指定邮箱；按 C
        键可快速写信。
      </p>
    </section>
  )
}
