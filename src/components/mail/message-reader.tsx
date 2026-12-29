import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import {
  RiCornerUpLeftLine,
  RiDownloadLine,
  RiForbidLine,
  RiMailOpenLine,
  RiMegaphoneLine,
  RiReplyAllLine,
  RiShareForwardLine,
} from '@remixicon/react'

import { Button, ButtonLink } from '#/components/base/buttons/button'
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
import { buildSrcDoc } from '#/lib/email-document'
import { blockMessageSenderFn, updateMessageFn } from '#/server/fns/mail'
import { localizeError } from '#/i18n/errors'
import type { MailboxView } from '#/server/mail/mailbox'
import { AttachmentList } from './reader/attachment-list'
import { MessageBody } from './reader/message-body'
import { MessageHeader } from './reader/message-header'
import { ReaderToolbar } from './reader/reader-toolbar'
import { ThreadPanel } from './reader/thread-panel'
import { ErrorState } from '#/components/application/errors/error-state'
import { MarkdownContent } from '#/components/application/ui/markdown-content'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'

import { useCompose } from './compose-context'

const rootApi = getRouteApi('__root__')

export function MessageReader({
  messageId,
  mailboxes,
}: {
  messageId: string
  mailboxes: MailboxView[]
}) {
  const { t, i18n } = useTranslation(['mail', 'common'])
  const navigate = useNavigate({ from: '/mail' })
  const queryClient = useQueryClient()
  const { openCompose } = useCompose()
  const { site } = rootApi.useLoaderData()
  const [allowImages, setAllowImages] = useState(false)
  const [blockOpen, setBlockOpen] = useState(false)
  const { progress, onScroll, reset } = useScrollFade()
  const markUnreadId = useRef<string | null>(null)
  const autoReadId = useRef<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // 换邮件必须重置：上一封放行过的远程图片不能延续到下一封（隐私）
    setAllowImages(false)
    setBlockOpen(false)
    markUnreadId.current = null
    autoReadId.current = null
    scrollRef.current?.scrollTo({ top: 0 })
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
          title={t('reader.loadFailedTitle')}
          onRetry={() => void query.refetch()}
        />
      </div>
    )
  }

  if (!message) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-body-regular text-text-tertiary">
        {t('reader.notFound')}
      </div>
    )
  }

  const fromMailbox = mailboxes.find((item) => item.id === message.mailboxId)
  const canReply = Boolean(
    fromMailbox &&
    (fromMailbox.kind === 'permanent' ||
      (fromMailbox.kind === 'temp' && site.allowTempSend)),
  )
  const replyDisabledHint =
    !canReply && fromMailbox?.kind === 'agent'
      ? t('reader.agentNoReply')
      : !canReply && fromMailbox?.kind === 'temp' && !site.allowTempSend
        ? t('reader.tempNoReply')
        : undefined
  const senderDomain = splitMailboxAddress(message.fromAddress).domain
  // 列表/工单类邮件用 Reply-To 指定回信地址；没有时才退回发件地址
  const replyTarget = message.replyTo[0] ?? message.fromAddress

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
        toast.success(t('reader.movedToTrash'))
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
            ? t('reader.movedToArchive')
            : action === 'spam'
              ? t('reader.markedSpam')
              : t('reader.movedToInbox'),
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
          ? t('reader.blocked', {
              value: result.entry.value,
              count: result.trashedCount,
            })
          : t('reader.blockedOnly', { value: result.entry.value }),
      )
      void navigate({ to: '/mail', search: (prev) => ({ ...prev }) })
    } catch (error) {
      toast.error(localizeError(t, error))
    }
  }

  function openReply(all: boolean) {
    if (!message || !canReply || !fromMailbox) return
    const subject = message.subject?.startsWith('Re:')
      ? message.subject
      : `Re: ${message.subject ?? ''}`
    const cc = all
      ? Array.from(
          new Set(
            [...message.to, ...message.cc].filter((address) => {
              const lower = address.toLowerCase()
              return (
                lower !== message.mailboxAddress.toLowerCase() &&
                lower !== replyTarget.toLowerCase()
              )
            }),
          ),
        ).join(', ')
      : undefined
    openCompose({
      fromMailboxId: fromMailbox.id,
      to: replyTarget,
      cc,
      inReplyTo: message.id,
      subject,
    })
  }

  function openForward() {
    if (!message || !canReply || !fromMailbox) return
    const header = [
      t('reader.forwardHeader'),
      t('reader.forwardFrom', {
        value: message.fromName
          ? `${message.fromName} <${message.fromAddress}>`
          : message.fromAddress,
      }),
      t('reader.forwardTime', {
        value: formatDateTime(message.receivedAt, i18n.language),
      }),
      t('reader.forwardTo', {
        value: message.to.join(', ') || t('reader.none'),
      }),
      message.cc.length > 0
        ? t('reader.forwardCc', { value: message.cc.join(', ') })
        : '',
      '',
    ]
      .filter(Boolean)
      .join('\n')
    openCompose({
      fromMailboxId: fromMailbox.id,
      subject: message.subject?.startsWith('Fwd:')
        ? message.subject
        : `Fwd: ${message.subject ?? ''}`,
      text: `${header}${message.text ?? ''}`,
    })
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-background-primary-default">
      <ReaderToolbar
        direction={message.direction}
        isStarred={message.isStarred}
        folder={message.folder}
        receivedAt={formatDateTime(message.receivedAt, i18n.language)}
        updating={updating}
        blocking={blocking}
        canReply={canReply}
        replyDisabledHint={replyDisabledHint}
        onBack={() =>
          void navigate({ to: '/mail', search: (prev) => ({ ...prev }) })
        }
        onReply={() => openReply(false)}
        onStar={() => void act('star')}
        onToggleArchive={() =>
          void act(message.folder === 'archive' ? 'inbox' : 'archive')
        }
        onToggleSpam={() =>
          void act(message.folder === 'spam' ? 'inbox' : 'spam')
        }
        onBlock={() => setBlockOpen(true)}
        onUnread={() => void act('unread')}
        onTrash={() => void act('trash')}
      />

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="h-full overflow-y-auto"
        >
          <div className="flex flex-col gap-4 p-5 lg:p-8">
            <MessageHeader
              subject={message.subject}
              fromName={message.fromName}
              fromAddress={message.fromAddress}
              replyTo={message.replyTo}
              to={message.to}
              cc={message.cc}
              bcc={message.bcc}
              mailboxAddress={message.mailboxAddress}
              direction={message.direction}
              attachmentCount={message.attachments.length}
            />

            {thread.data ? (
              <ThreadPanel
                total={thread.data.total}
                items={thread.data.items}
                activeId={messageId}
                onOpen={(id) =>
                  void navigate({
                    to: '/mail/$messageId',
                    params: { messageId: id },
                    search: (prev) => ({ ...prev }),
                  })
                }
              />
            ) : null}

            <Divider />

            <AttachmentList
              files={message.attachments}
              direction={message.direction}
              downloadEnabled={message.attachmentDownload}
            />

            <MessageBody
              html={message.html}
              text={message.text}
              srcDoc={srcDoc}
              allowImages={allowImages}
              onAllowImages={() => setAllowImages(true)}
            />

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {message.direction === 'inbound' ? (
                <>
                  <Button
                    variant="secondary"
                    leadingIcon={RiCornerUpLeftLine}
                    title={replyDisabledHint}
                    disabled={!canReply}
                    onClick={() => openReply(false)}
                  >
                    {t('reader.reply')}
                  </Button>
                  <Button
                    variant="secondary"
                    leadingIcon={RiReplyAllLine}
                    title={replyDisabledHint}
                    disabled={!canReply}
                    onClick={() => openReply(true)}
                  >
                    {t('reader.replyAll')}
                  </Button>
                  <Button
                    variant="secondary"
                    leadingIcon={RiShareForwardLine}
                    title={replyDisabledHint}
                    disabled={!canReply}
                    onClick={openForward}
                  >
                    {t('reader.forward')}
                  </Button>
                </>
              ) : null}
              <ButtonLink
                variant="secondary"
                leadingIcon={RiDownloadLine}
                href={`/api/messages/${encodeURIComponent(message.id)}/eml`}
                download
              >
                {t('reader.exportEml')}
              </ButtonLink>
              {message.direction === 'inbound' && replyDisabledHint ? (
                <span className="text-caption-1-regular text-text-tertiary">
                  {replyDisabledHint}
                </span>
              ) : null}
            </div>
          </div>
        </div>
        <ScrollFade progress={progress} />
      </div>

      <Modal isOpen={blockOpen} onOpenChange={setBlockOpen} size="sm">
        {(renderProps) => (
          <>
            <ModalHeader
              title={t('reader.blockTitle')}
              description={t('reader.blockDescription')}
              icon={RiForbidLine}
            />
            <ModalBody className="flex flex-col gap-2">
              <Button
                variant="secondary"
                className="justify-start"
                disabled={blocking}
                onClick={() => void blockSender('address')}
              >
                {t('reader.blockAddress', { address: message.fromAddress })}
              </Button>
              {senderDomain ? (
                <Button
                  variant="secondary"
                  className="justify-start"
                  disabled={blocking}
                  onClick={() => void blockSender('domain')}
                >
                  {t('reader.blockDomain', { domain: senderDomain })}
                </Button>
              ) : null}
            </ModalBody>
            <ModalFooter>
              <Button
                variant="secondary"
                disabled={blocking}
                onClick={renderProps.close}
              >
                {t('common:actions.cancel')}
              </Button>
            </ModalFooter>
          </>
        )}
      </Modal>
    </section>
  )
}

export function ReaderPlaceholder() {
  const { t } = useTranslation('mail')
  const { site } = rootApi.useLoaderData()
  const { progress, onScroll } = useScrollFade()
  const hasAnnouncement = site.announcementMarkdown.trim().length > 0

  return (
    <section className="relative hidden min-w-0 flex-1 flex-col bg-background-secondary-default md:flex">
      <div onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex min-h-full flex-col items-center justify-center gap-3 p-8 text-center">
          {hasAnnouncement ? (
            <aside
              aria-label={t('reader.announcementTitle')}
              className="mb-4 w-full max-w-lg rounded-3xl border border-border-button-default bg-background-primary-default p-5 text-start"
            >
              <div className="mb-3 flex items-center gap-2 text-body-medium text-text-primary">
                <RiMegaphoneLine
                  className="size-4 text-foreground-icon-secondary"
                  aria-hidden
                />
                <span>{t('reader.announcementTitle')}</span>
              </div>
              <MarkdownContent source={site.announcementMarkdown} />
            </aside>
          ) : null}
          <RiMailOpenLine
            className="size-12 text-foreground-icon-quaternary"
            aria-hidden
          />
          <p className="text-body-medium text-text-secondary">
            {t('reader.selectMessage')}
          </p>
          <p className="max-w-xs text-caption-1-regular text-text-tertiary">
            {t('reader.selectHint')}
          </p>
        </div>
      </div>
      <ScrollFade
        progress={progress}
        surfaceClassName="from-background-secondary-default"
      />
    </section>
  )
}
