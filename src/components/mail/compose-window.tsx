import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RiArrowUpSLine,
  RiAttachment2,
  RiCheckLine,
  RiCloseLine,
  RiCollapseDiagonalLine,
  RiErrorWarningLine,
  RiEyeLine,
  RiFontFamily,
  RiFullscreenLine,
  RiInformationLine,
  RiMoreLine,
  RiPencilLine,
  RiSubtractLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { LinkButton } from '#/components/base/buttons/link-button'
import {
  Dropdown,
  DropdownItem,
  DropdownPopover,
  DropdownTrigger,
} from '#/components/base/dropdown/dropdown'
import { Input } from '#/components/base/input/input'
import { Select, SelectItem } from '#/components/base/select/select'
import { toast } from '#/components/base/toast/toast'
import { formatBytes, formatDateTime, quotaQuery } from '#/lib/api'
import { parseAddress } from '#/lib/email-address'
import {
  MAX_HTML_CHARS,
  MAX_MARKDOWN_CHARS,
  renderComposeBody,
} from '#/lib/markdown'
import { queryKeys } from '#/lib/query-keys'
import type { MailboxView } from '#/server/mail/mailbox'
import { getSendStatusFn, sendMailFn } from '#/server/fns/mail'
import { localizeError } from '#/i18n/errors'
import { cx } from '#/utils/cx'

import { ComposeBodyField } from './compose/compose-body-field'
import {
  ComposeIconButton,
  composeIconControl,
} from './compose/compose-icon-button'
import type { ComposeBodyMode, ComposeSeed } from './compose/compose-types'
import { removeComposeDraft, saveComposeDraft } from './compose/draft-store'
import { RecipientField } from './compose/recipient-field'
import {
  collectRecipients,
  recipientsFromString,
  serializeRecipients,
} from './compose/recipients'
import type { RecipientInput } from './compose/recipients'
import { requestMailRefresh } from './refresh-bus'

const MAX_ATTACHMENTS = 3
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
const ATTACHMENT_SIZE_LABEL = '10MB'
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface PendingAttachment {
  key: string
  filename: string
  contentType: string
  size: number
  /** 不带 data: 前缀的 base64，与后端 sendSchema 一致 */
  content: string
}

/**
 * Gmail 风格的写信窗口：浮在页面右下角，可同时开多个，各自最小化/全屏，
 * 每个窗口的草稿都按自己的 id 存在本机。发送仍走 sendMailFn，配额、幂等键、
 * 结果未知时的查询逻辑与原来的 Modal 保持一致。
 */
export function ComposeWindow({
  sessionId,
  ownerId,
  seed,
  mailboxes,
  allowTempSend,
  minimized,
  fullscreen,
  onMinimize,
  onRestore,
  onToggleFullscreen,
  onClose,
}: {
  sessionId: string
  ownerId?: string
  seed: ComposeSeed
  mailboxes: MailboxView[]
  allowTempSend: boolean
  minimized: boolean
  fullscreen: boolean
  onMinimize: () => void
  onRestore: () => void
  onToggleFullscreen: () => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation(['mail', 'common'])
  const queryClient = useQueryClient()
  const titleId = useId()
  const quota = useQuery(quotaQuery)
  const allowSend = quota.data?.allowSend ?? true
  const allowSendAttachments = quota.data?.allowSendAttachments ?? true

  const sendable = useMemo(
    () =>
      mailboxes.filter(
        (item) =>
          item.status === 'active' &&
          (item.kind === 'permanent' || allowTempSend),
      ),
    [mailboxes, allowTempSend],
  )

  const [fromId, setFromId] = useState<string | null>(seed.fromId ?? null)
  const [to, setTo] = useState<RecipientInput>(() =>
    recipientsFromString(seed.to),
  )
  const [cc, setCc] = useState<RecipientInput>(() =>
    recipientsFromString(seed.cc),
  )
  const [bcc, setBcc] = useState<RecipientInput>(() =>
    recipientsFromString(seed.bcc),
  )
  const [showCc, setShowCc] = useState(Boolean(seed.cc?.trim()))
  const [showBcc, setShowBcc] = useState(Boolean(seed.bcc?.trim()))
  const [focusTarget, setFocusTarget] = useState<'to' | 'cc' | 'bcc' | 'body'>(
    () =>
      !seed.to && !seed.cc && !seed.bcc && !seed.subject && !seed.text
        ? 'to'
        : 'body',
  )
  const [subject, setSubject] = useState(seed.subject ?? '')
  const [text, setText] = useState(seed.text ?? '')
  const [bodyMode, setBodyMode] = useState<ComposeBodyMode>(
    seed.mode ?? 'markdown',
  )
  const [bodyView, setBodyView] = useState<'write' | 'preview'>('write')
  const [showFormatting, setShowFormatting] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const draftDisabledRef = useRef(false)
  // 结果未知时保留幂等键与发件邮箱，允许用户按同键查询，而不是只能重写一封
  const [uncertain, setUncertain] = useState<{
    key: string
    fromMailboxId: string
  } | null>(null)
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  )
  const [statusText, setStatusText] = useState<string | null>(null)
  const [draftRestored, setDraftRestored] = useState(Boolean(seed.restored))
  const [inReplyTo, setInReplyTo] = useState<string | undefined>(seed.inReplyTo)

  // 邮箱列表异步加载或刷新时，确保当前选择仍有效；不覆盖用户已选中的邮箱
  useEffect(() => {
    if (sendable.length === 0) {
      if (fromId !== null) setFromId(null)
      return
    }
    if (fromId && sendable.some((item) => item.id === fromId)) return
    const preferred =
      seed.fromId && sendable.some((item) => item.id === seed.fromId)
        ? seed.fromId
        : sendable[0]?.id
    if (preferred) setFromId(preferred)
  }, [sendable, fromId, seed.fromId])

  // 每个窗口各自保存草稿；内容归零时顺手删掉空草稿
  useEffect(() => {
    if (draftDisabledRef.current) return
    const timer = setTimeout(() => {
      if (draftDisabledRef.current) return
      saveComposeDraft(ownerId, {
        id: sessionId,
        fromId: fromId ?? undefined,
        to: serializeRecipients(to),
        cc: serializeRecipients(cc),
        bcc: serializeRecipients(bcc),
        subject,
        text,
        mode: bodyMode,
        inReplyTo,
        updatedAt: Date.now(),
      })
    }, 500)
    return () => clearTimeout(timer)
  }, [
    ownerId,
    sessionId,
    fromId,
    to,
    cc,
    bcc,
    subject,
    text,
    bodyMode,
    inReplyTo,
  ])

  function currentDraft() {
    return {
      id: sessionId,
      fromId: fromId ?? undefined,
      to: serializeRecipients(to),
      cc: serializeRecipients(cc),
      bcc: serializeRecipients(bcc),
      subject,
      text,
      mode: bodyMode,
      inReplyTo,
      updatedAt: Date.now(),
    }
  }

  function flushDraft() {
    if (draftDisabledRef.current) return
    saveComposeDraft(ownerId, currentDraft())
  }

  function clearDraft() {
    removeComposeDraft(ownerId, sessionId)
    setTo(recipientsFromString())
    setCc(recipientsFromString())
    setBcc(recipientsFromString())
    setShowCc(false)
    setShowBcc(false)
    setSubject('')
    setText('')
    setBodyMode('markdown')
    setBodyView('write')
    setShowFormatting(false)
    setInReplyTo(undefined)
    setAttachments([])
    setDraftRestored(false)
  }

  function minimize() {
    if (minimized) {
      onRestore()
      return
    }
    flushDraft()
    onMinimize()
  }

  function close() {
    flushDraft()
    onClose()
  }

  function changeBodyMode(next: ComposeBodyMode) {
    setMoreOpen(false)
    setBodyMode(next)
    if (next === 'plain') {
      setBodyView('write')
      setShowFormatting(false)
    }
  }

  function togglePreview() {
    if (bodyMode !== 'markdown') return
    setBodyView((current) => (current === 'preview' ? 'write' : 'preview'))
  }

  async function submit() {
    if (sendingRef.current) return
    if (!allowSend) {
      toast.error(t('compose.errNoSend'))
      return
    }
    if (attachments.length > 0 && !allowSendAttachments) {
      toast.error(t('compose.errNoAttachment'))
      return
    }
    if (!fromId) {
      toast.error(t('compose.errSelectFrom'))
      return
    }

    const toList = collectRecipients(to)
    const ccList = collectRecipients(cc)
    const bccList = collectRecipients(bcc)
    if (toList.length === 0) {
      toast.error(t('compose.errNoRecipient'))
      return
    }
    const invalid = [...toList, ...ccList, ...bccList].find((value) => {
      const address = parseAddress(value).address
      return !EMAIL_RE.test(address)
    })
    if (invalid) {
      toast.error(
        t('compose.errInvalidRecipient', {
          address: parseAddress(invalid).address || invalid,
        }),
      )
      return
    }

    if (!text.trim()) {
      toast.error(t('compose.errEmptyBody'))
      return
    }

    // Markdown 正文一次解析，同时拿到纯文本与富文本；纯文本模式沿用原行为
    const rendered = bodyMode === 'markdown' ? renderComposeBody(text) : null
    const bodyText = rendered ? rendered.text : text
    const bodyHtml = rendered?.html || undefined
    if (!bodyText.trim() && !bodyHtml) {
      toast.error(t('compose.errEmptyBody'))
      return
    }
    if (
      bodyText.length > MAX_MARKDOWN_CHARS ||
      (bodyHtml?.length ?? 0) > MAX_HTML_CHARS
    ) {
      toast.error(t('compose.errBodyTooLong'))
      return
    }

    sendingRef.current = true
    setSending(true)
    try {
      const result = await sendMailFn({
        data: {
          fromMailboxId: fromId,
          to: toList,
          cc: ccList,
          bcc: bccList,
          attachments: attachments.map((item) => ({
            filename: item.filename,
            contentType: item.contentType || undefined,
            content: item.content,
          })),
          subject: subject.trim() || undefined,
          text: bodyText,
          html: bodyHtml,
          idempotencyKey,
          inReplyTo,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        // 结果未知时保留原幂等键；明确失败后才换新键，避免重复邮件
        if (
          result.error.code !== 'send_uncertain' &&
          result.error.code !== 'provider_retryable'
        ) {
          setIdempotencyKey(crypto.randomUUID())
          setUncertain(null)
        } else {
          setUncertain({ key: idempotencyKey, fromMailboxId: fromId })
        }
        return
      }

      draftDisabledRef.current = true
      removeComposeDraft(ownerId, sessionId)
      setUncertain(null)
      setStatusText(null)
      toast.success(t('compose.sent'))
      // 只刷新配额；列表由 requestMailRefresh 触发首页刷新
      void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
      requestMailRefresh()
      onClose()
    } catch {
      // 网络中断时无法判断服务商是否已受理：保留幂等键并进入待确认状态，
      // 避免用户重开写信后生成新键导致重复发送
      setUncertain({ key: idempotencyKey, fromMailboxId: fromId })
      toast.error(t('compose.errUncertain'))
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  function handleWindowKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return
    if (event.nativeEvent.isComposing) return
    event.preventDefault()
    void submit()
  }

  async function addFiles(files: FileList | null) {
    if (!files || files.length === 0) return
    const next = [...attachments]
    for (const file of Array.from(files)) {
      if (next.length >= MAX_ATTACHMENTS) {
        toast.error(
          t('compose.errTooManyAttachments', { max: MAX_ATTACHMENTS }),
        )
        break
      }
      if (file.size === 0) {
        toast.error(t('compose.errEmptyFile', { name: file.name }))
        continue
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        toast.error(
          t('compose.errFileTooLarge', {
            name: file.name,
            size: ATTACHMENT_SIZE_LABEL,
          }),
        )
        continue
      }
      const total = next.reduce((sum, item) => sum + item.size, 0) + file.size
      if (total > MAX_ATTACHMENT_BYTES) {
        toast.error(
          t('compose.errTotalTooLarge', { size: ATTACHMENT_SIZE_LABEL }),
        )
        break
      }
      try {
        const content = await readBase64(file)
        next.push({
          key: crypto.randomUUID(),
          filename: file.name,
          contentType: file.type,
          size: file.size,
          content,
        })
      } catch {
        toast.error(t('compose.errReadFile', { name: file.name }))
      }
    }
    setAttachments(next)
  }

  async function checkStatus() {
    if (!uncertain) return
    const result = await getSendStatusFn({
      data: {
        idempotencyKey: uncertain.key,
        fromMailboxId: uncertain.fromMailboxId,
      },
    })
    if (!result.ok) {
      setStatusText(localizeError(t, result.error))
      return
    }
    const labels: Record<string, string> = {
      pending: t('compose.status.queued'),
      processing: t('compose.status.processing'),
      submitted: t('compose.status.submitted'),
      succeeded: t('compose.status.succeeded'),
      failed: t('compose.status.failed'),
      uncertain: t('compose.status.uncertain'),
    }
    setStatusText(
      t('compose.statusAt', {
        status: labels[result.data.status] ?? result.data.status,
        time: formatDateTime(result.data.updatedAt, i18n.language),
      }),
    )
  }

  const quotaText = quota.data
    ? t('compose.quotaRemaining', {
        remaining: quota.data.remaining,
        limit: quota.data.limit,
      })
    : quota.isError
      ? t('quotaFailed')
      : t('compose.quotaLoading')
  const quotaTone =
    quota.isError || (quota.data && quota.data.remaining <= 0)
      ? 'text-text-error-primary'
      : 'text-text-tertiary'
  const attachDisabled =
    !allowSendAttachments || attachments.length >= MAX_ATTACHMENTS
  const attachTitle = !allowSendAttachments
    ? t('compose.attachmentsDisabled')
    : t('compose.attachmentsHint', {
        max: MAX_ATTACHMENTS,
        size: ATTACHMENT_SIZE_LABEL,
      })
  const attachmentsSlot =
    attachments.length > 0 ? (
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-separator-border bg-background-secondary-default px-4 py-2">
        {attachments.map((item) => (
          <div
            key={item.key}
            className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-border-button-default bg-background-primary-default py-1 ps-2 pe-1"
          >
            <RiAttachment2
              className="size-4 shrink-0 text-foreground-icon-tertiary"
              aria-hidden
            />
            <span className="min-w-0 max-w-56 truncate text-caption-1-regular text-text-secondary">
              {item.filename}
            </span>
            <span className="shrink-0 text-caption-1-regular text-text-tertiary">
              {formatBytes(item.size)}
            </span>
            <ComposeIconButton
              size="xs"
              icon={RiCloseLine}
              label={t('compose.removeAttachment', { name: item.filename })}
              title={t('compose.removeAttachment', { name: item.filename })}
              onClick={() =>
                setAttachments((current) =>
                  current.filter((file) => file.key !== item.key),
                )
              }
            />
          </div>
        ))}
      </div>
    ) : null

  const revealAddressFields = (!showCc || !showBcc) && (
    <>
      {!showCc ? (
        <LinkButton
          variant="secondary"
          size="xs"
          onClick={() => {
            setShowCc(true)
            setFocusTarget('cc')
          }}
        >
          {t('compose.addCc')}
        </LinkButton>
      ) : null}
      {!showBcc ? (
        <LinkButton
          variant="secondary"
          size="xs"
          onClick={() => {
            setShowBcc(true)
            setFocusTarget('bcc')
          }}
        >
          {t('compose.addBcc')}
        </LinkButton>
      ) : null}
    </>
  )

  return (
    <section
      role="dialog"
      aria-modal={false}
      aria-labelledby={titleId}
      onKeyDown={handleWindowKeyDown}
      className={cx(
        'pointer-events-auto flex min-h-0 w-full flex-col overflow-hidden rounded-3xl border border-border-button-default bg-background-primary-default shadow-xl sm:w-[min(560px,calc(100vw-2rem))]',
        minimized
          ? 'shrink-0'
          : cx('flex-1', fullscreen ? 'sm:w-full' : 'sm:max-h-[640px]'),
      )}
    >
      <div
        className={cx(
          'flex h-11 shrink-0 items-center gap-1 bg-background-secondary-default ps-4 pe-1',
          !minimized && 'border-b border-separator-border',
        )}
      >
        <h2
          id={titleId}
          className="min-w-0 flex-1 truncate text-body-medium text-text-primary"
        >
          {t('compose.title')}
        </h2>
        {!minimized ? (
          <span
            className={cx(
              'hidden shrink-0 px-1 text-caption-1-regular md:block',
              quotaTone,
            )}
          >
            {quotaText}
          </span>
        ) : null}
        <div className="flex shrink-0 items-center gap-0.5">
          <ComposeIconButton
            icon={minimized ? RiArrowUpSLine : RiSubtractLine}
            label={minimized ? t('compose.restore') : t('compose.minimize')}
            title={minimized ? t('compose.restore') : t('compose.minimize')}
            onClick={minimize}
          />
          {!minimized ? (
            <ComposeIconButton
              className="hidden sm:inline-flex"
              icon={fullscreen ? RiCollapseDiagonalLine : RiFullscreenLine}
              label={
                fullscreen
                  ? t('compose.exitFullscreen')
                  : t('compose.fullscreen')
              }
              title={
                fullscreen
                  ? t('compose.exitFullscreen')
                  : t('compose.fullscreen')
              }
              aria-pressed={fullscreen}
              onClick={onToggleFullscreen}
            />
          ) : null}
          <ComposeIconButton
            icon={RiCloseLine}
            label={t('compose.closeHint')}
            title={t('compose.closeHint')}
            onClick={close}
          />
        </div>
      </div>

      <div
        className={cx('min-h-0 flex-1 flex-col', minimized ? 'hidden' : 'flex')}
      >
        {!allowSend ? (
          <div className="shrink-0 border-b border-separator-border bg-background-tertiary-error px-4 py-2 text-caption-1-regular text-text-error-primary">
            {t('compose.noSendPermission')}
          </div>
        ) : null}

        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-separator-border px-4">
          <span className="shrink-0 text-body-regular text-text-tertiary">
            {t('compose.from')}
          </span>
          {sendable.length > 0 ? (
            <Select
              aria-label={t('compose.from')}
              placeholder={t('compose.selectFrom')}
              selectedKey={fromId}
              onSelectionChange={(key) => {
                if (key != null) setFromId(String(key))
              }}
              className="min-w-0 flex-1"
              triggerClassName="h-10 border-0 bg-transparent p-0 text-body-regular shadow-none hover:bg-transparent"
              popoverClassName="w-[min(360px,calc(100vw-2rem))] min-w-0"
            >
              {sendable.map((item) => (
                <SelectItem key={item.id} id={item.id} textValue={item.address}>
                  {item.address}
                </SelectItem>
              ))}
            </Select>
          ) : (
            <span className="min-w-0 flex-1 truncate text-caption-1-regular text-text-tertiary">
              {allowTempSend
                ? t('compose.noSendMailbox')
                : t('compose.noPermanentMailbox')}
            </span>
          )}
        </div>

        <RecipientField
          label={t('compose.to')}
          placeholder={t('compose.to')}
          value={to}
          onChange={setTo}
          autoFocus={focusTarget === 'to'}
          trailing={revealAddressFields}
        />

        {showCc ? (
          <RecipientField
            label={t('compose.cc')}
            placeholder={t('compose.cc')}
            value={cc}
            onChange={setCc}
            autoFocus={focusTarget === 'cc'}
          />
        ) : null}

        {showBcc ? (
          <RecipientField
            label={t('compose.bcc')}
            placeholder={t('compose.bcc')}
            value={bcc}
            onChange={setBcc}
            autoFocus={focusTarget === 'bcc'}
          />
        ) : null}

        <div className="shrink-0 border-b border-separator-border px-4">
          <Input
            aria-label={t('compose.subject')}
            placeholder={t('compose.subject')}
            value={subject}
            onChange={setSubject}
            fieldClassName="h-10 items-center rounded-none bg-transparent p-0 focus-within:ring-border-focus-ring"
            inputClassName="h-10 px-0"
          />
        </div>

        {draftRestored ? (
          <div className="flex shrink-0 items-center gap-2 border-b border-separator-border bg-background-secondary-default px-4 py-1.5 text-caption-1-regular text-text-secondary">
            <RiInformationLine
              className="size-4 shrink-0 text-foreground-icon-tertiary"
              aria-hidden
            />
            <span className="min-w-0 flex-1">{t('compose.draftRestored')}</span>
            <LinkButton
              variant="secondary"
              size="xs"
              className="shrink-0"
              onClick={clearDraft}
            >
              {t('compose.clearDraft')}
            </LinkButton>
          </div>
        ) : null}

        <ComposeBodyField
          mode={bodyMode}
          view={bodyView}
          showFormatting={showFormatting}
          value={text}
          onChange={setText}
          autoFocus={focusTarget === 'body'}
          attachmentsSlot={attachmentsSlot}
        />

        {uncertain ? (
          <div className="shrink-0 border-t border-separator-border bg-background-secondary-default px-4 py-3">
            <div className="flex items-start gap-2">
              <RiErrorWarningLine
                className="mt-0.5 size-4 shrink-0 text-text-error-primary"
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <p className="text-caption-1-semibold text-text-primary">
                  {t('compose.statusPending')}
                </p>
                <p className="mt-0.5 text-caption-1-regular text-text-secondary">
                  {t('compose.statusHint')}
                </p>
                <p className="mt-1 break-all font-mono text-caption-1-regular text-text-tertiary">
                  {uncertain.key}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => void checkStatus()}
                  >
                    {t('compose.queryStatus')}
                  </Button>
                  {statusText ? (
                    <span className="text-caption-1-regular text-text-secondary">
                      {statusText}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex shrink-0 items-center gap-1 border-t border-separator-border bg-background-primary-default px-3 py-2">
          <Button
            size="small"
            onClick={() => void submit()}
            disabled={sending || sendable.length === 0 || !allowSend}
            title={t('compose.sendHint')}
          >
            {sending ? t('compose.sending') : t('compose.send')}
          </Button>

          <div className="ms-auto flex items-center gap-0.5">
            {bodyMode === 'markdown' ? (
              <>
                <ComposeIconButton
                  icon={RiFontFamily}
                  label={t('compose.body.formatting')}
                  title={t('compose.body.formatting')}
                  aria-pressed={showFormatting}
                  onClick={() => setShowFormatting((current) => !current)}
                  className={
                    showFormatting
                      ? 'bg-background-tertiary-default text-foreground-icon-primary'
                      : undefined
                  }
                />
                <ComposeIconButton
                  icon={bodyView === 'preview' ? RiPencilLine : RiEyeLine}
                  label={
                    bodyView === 'preview'
                      ? t('compose.body.write')
                      : t('compose.body.preview')
                  }
                  title={
                    bodyView === 'preview'
                      ? t('compose.body.write')
                      : t('compose.body.preview')
                  }
                  aria-pressed={bodyView === 'preview'}
                  onClick={togglePreview}
                  className={
                    bodyView === 'preview'
                      ? 'bg-background-tertiary-default text-foreground-icon-primary'
                      : undefined
                  }
                />
              </>
            ) : null}

            <ComposeIconButton
              icon={RiAttachment2}
              label={t('compose.addAttachment')}
              title={attachTitle}
              disabled={attachDisabled}
              onClick={() => fileInputRef.current?.click()}
            />

            <Dropdown isOpen={moreOpen} onOpenChange={setMoreOpen}>
              <DropdownTrigger
                aria-label={t('compose.more')}
                className={cx(
                  composeIconControl,
                  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg outline-none',
                  'focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-border-focus-ring',
                )}
              >
                <RiMoreLine className="size-[18px]" aria-hidden />
              </DropdownTrigger>
              <DropdownPopover
                aria-label={t('compose.body.format')}
                placement="top end"
              >
                <DropdownItem
                  selected={bodyMode === 'markdown'}
                  onSelect={() => changeBodyMode('markdown')}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {t('compose.body.markdown')}
                  </span>
                  {bodyMode === 'markdown' ? (
                    <RiCheckLine
                      className="size-4 shrink-0 text-text-primary"
                      aria-hidden
                    />
                  ) : null}
                </DropdownItem>
                <DropdownItem
                  selected={bodyMode === 'plain'}
                  onSelect={() => changeBodyMode('plain')}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {t('compose.body.plain')}
                  </span>
                  {bodyMode === 'plain' ? (
                    <RiCheckLine
                      className="size-4 shrink-0 text-text-primary"
                      aria-hidden
                    />
                  ) : null}
                </DropdownItem>
              </DropdownPopover>
            </Dropdown>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              void addFiles(event.target.files)
              event.target.value = ''
            }}
          />
        </div>
      </div>
    </section>
  )
}

/** FileReader 的 data URL 去掉前缀就是 sendSchema 需要的 base64。 */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const value = String(reader.result ?? '')
      const comma = value.indexOf(',')
      resolve(comma >= 0 ? value.slice(comma + 1) : value)
    }
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsDataURL(file)
  })
}
