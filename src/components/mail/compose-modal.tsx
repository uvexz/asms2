import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiAttachment2, RiCloseLine, RiSendPlaneLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { IconButton } from '#/components/base/buttons/icon-button'
import { Input } from '#/components/base/input/input'
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { toast } from '#/components/base/toast/toast'
import { formatBytes, formatDateTime, quotaQuery } from '#/lib/api'
import {
  MAX_HTML_CHARS,
  MAX_MARKDOWN_CHARS,
  renderComposeBody,
} from '#/lib/markdown'
import { queryKeys } from '#/lib/query-keys'
import type { MailboxView } from '#/server/mail/mailbox'
import { getSendStatusFn, sendMailFn } from '#/server/fns/mail'

import { ComposeBodyField } from './compose/compose-body-field'
import type { ComposeBodyMode } from './compose/compose-body-field'
import { requestMailRefresh } from './refresh-bus'
import { localizeError } from '#/i18n/errors'

const MAX_ATTACHMENTS = 3
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
const DRAFT_STORAGE_KEY = 'asms2:compose:draft:v1'

interface ComposeDraft {
  fromId?: string
  to?: string
  cc?: string
  bcc?: string
  subject?: string
  /** Markdown 源码（纯文本模式下就是原文） */
  text?: string
  mode?: ComposeBodyMode
}

interface PendingAttachment {
  key: string
  filename: string
  contentType: string
  size: number
  /** 不带 data: 前缀的 base64，与后端 sendSchema 一致 */
  content: string
}

export function ComposeModal({
  isOpen,
  onOpenChange,
  mailboxes,
  allowTempSend,
  defaultFromId,
  defaultTo,
  defaultCc,
  defaultSubject,
  defaultText,
  defaultInReplyTo,
  draftOwnerId,
}: {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  mailboxes: MailboxView[]
  allowTempSend: boolean
  defaultFromId?: string
  defaultTo?: string
  defaultCc?: string
  defaultSubject?: string
  defaultText?: string
  defaultInReplyTo?: string
  /** 本机草稿按用户隔离，避免共享浏览器上串号 */
  draftOwnerId?: string
}) {
  const { t, i18n } = useTranslation(['mail', 'common'])
  const queryClient = useQueryClient()
  const quota = useQuery({ ...quotaQuery, enabled: isOpen })
  // 发件与发送附件权限按等级解析；加载完成前不禁用，最终以服务端校验为准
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

  // 邮箱列表每 60 秒可能刷新；用 ref 读取，避免把它放进「打开时初始化」的依赖里
  const sendableRef = useRef(sendable)
  sendableRef.current = sendable

  const [fromId, setFromId] = useState<string | null>(null)
  const [to, setTo] = useState('')
  const [cc, setCc] = useState('')
  const [showCc, setShowCc] = useState(false)
  const [bcc, setBcc] = useState('')
  const [showBcc, setShowBcc] = useState(false)
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  // 默认 Markdown：写的是源码，发送时渲染成 HTML；切纯文本就是改造前的行为
  const [bodyMode, setBodyMode] = useState<ComposeBodyMode>('markdown')
  const [sending, setSending] = useState(false)
  // 每次打开写信递增；旧请求晚返回时不能关闭/清空新窗口
  const sendTokenRef = useRef(0)
  // 每次打开写信是一个新请求；网络中断/结果未知时保留此键重试。
  const [draftKey, setDraftKey] = useState(() => crypto.randomUUID())
  // 结果未知时保留幂等键与发件箱，允许用户按同键查询，而不是只能重新写一封
  const [uncertain, setUncertain] = useState<{
    key: string
    fromMailboxId: string
  } | null>(null)
  const [statusText, setStatusText] = useState<string | null>(null)
  const [draftRestored, setDraftRestored] = useState(false)
  const draftStorageKey = draftOwnerId
    ? `${DRAFT_STORAGE_KEY}:${draftOwnerId}`
    : DRAFT_STORAGE_KEY
  const isFreshCompose =
    !defaultTo &&
    !defaultCc &&
    !defaultSubject &&
    !defaultText &&
    !defaultInReplyTo

  function clearDraft() {
    try {
      localStorage.removeItem(draftStorageKey)
    } catch {
      // 隐私模式下 localStorage 不可用；忽略即可
    }
    setDraftRestored(false)
  }

  useEffect(() => {
    if (!isOpen) return
    setFromId(defaultFromId ?? sendableRef.current.at(0)?.id ?? null)
    setTo(defaultTo ?? '')
    setCc(defaultCc ?? '')
    setShowCc(Boolean(defaultCc))
    setSubject(defaultSubject ?? '')
    setText(defaultText ?? '')
    setBodyMode('markdown')
    setBcc('')
    setShowBcc(false)
    setAttachments([])
    setDraftKey(crypto.randomUUID())
    setUncertain(null)
    setStatusText(null)
    setDraftRestored(false)
    setSending(false)
    sendTokenRef.current += 1

    // 只对「新写信」恢复草稿；回复/转发不应覆盖用户正在写的新邮件
    if (isFreshCompose) {
      try {
        const raw = localStorage.getItem(draftStorageKey)
        if (raw) {
          const draft = JSON.parse(raw) as ComposeDraft
          if (draft.to || draft.subject || draft.text) {
            setTo(draft.to ?? '')
            setCc(draft.cc ?? '')
            setShowCc(Boolean(draft.cc))
            setBcc(draft.bcc ?? '')
            setShowBcc(Boolean(draft.bcc))
            setSubject(draft.subject ?? '')
            setText(draft.text ?? '')
            if (draft.mode === 'plain' || draft.mode === 'markdown') {
              setBodyMode(draft.mode)
            }
            if (
              draft.fromId &&
              sendableRef.current.some((item) => item.id === draft.fromId)
            ) {
              setFromId(draft.fromId)
            }
            setDraftRestored(true)
          }
        }
      } catch {
        // 坏草稿不影响写信
      }
    }
    // 只在打开时初始化，避免后台刷新把正在编辑的内容重置
  }, [
    isOpen,
    defaultFromId,
    defaultTo,
    defaultCc,
    defaultSubject,
    defaultText,
    isFreshCompose,
  ])

  // 新写信自动存本机草稿；回复/转发不写，避免覆盖
  useEffect(() => {
    if (!isOpen || !isFreshCompose) return
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(
          draftStorageKey,
          JSON.stringify({
            fromId,
            to,
            cc,
            bcc,
            subject,
            text,
            mode: bodyMode,
          }),
        )
      } catch {
        // 配额满或隐私模式：忽略
      }
    }, 500)
    return () => clearTimeout(timer)
  }, [
    isOpen,
    isFreshCompose,
    draftStorageKey,
    fromId,
    to,
    cc,
    bcc,
    subject,
    text,
    bodyMode,
  ])

  async function submit() {
    if (sending) return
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
    if (!to.trim()) {
      toast.error(t('compose.errNoRecipient'))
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

    setSending(true)
    const token = ++sendTokenRef.current
    try {
      const result = await sendMailFn({
        data: {
          fromMailboxId: fromId,
          to: to
            .split(/[,;\s]+/)
            .map((item) => item.trim())
            .filter(Boolean),
          cc: cc
            .split(/[,;\s]+/)
            .map((item) => item.trim())
            .filter(Boolean),
          bcc: bcc
            .split(/[,;\s]+/)
            .map((item) => item.trim())
            .filter(Boolean),
          attachments: attachments.map((item) => ({
            filename: item.filename,
            contentType: item.contentType || undefined,
            content: item.content,
          })),
          subject: subject.trim() || undefined,
          text: bodyText,
          html: bodyHtml,
          idempotencyKey: draftKey,
          inReplyTo: defaultInReplyTo,
        },
      })
      if (!result.ok) {
        if (token !== sendTokenRef.current) return
        toast.error(localizeError(t, result.error))
        // 结果未知时保留原幂等键；明确失败后才换新键，避免重复邮件。
        if (
          result.error.code !== 'send_uncertain' &&
          result.error.code !== 'provider_retryable'
        ) {
          setDraftKey(crypto.randomUUID())
          setUncertain(null)
        } else {
          setUncertain({ key: draftKey, fromMailboxId: fromId })
        }
        return
      }

      setUncertain(null)
      if (token !== sendTokenRef.current) return
      setStatusText(null)
      clearDraft()
      toast.success(t('compose.sent'))
      // 只刷新列表首页与配额；不再把无限列表的全部分页重取一遍
      void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
      requestMailRefresh()
      onOpenChange(false)
    } catch {
      // 网络中断时无法判断服务商是否已受理：保留幂等键并进入待确认状态，
      // 避免用户重开写信后生成新键导致重复发送。
      if (token !== sendTokenRef.current) return
      setUncertain({ key: draftKey, fromMailboxId: fromId })
      toast.error(t('compose.errUncertain'))
    } finally {
      if (token === sendTokenRef.current) setSending(false)
    }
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
          t('compose.errFileTooLarge', { name: file.name, size: '10MB' }),
        )
        continue
      }
      const total = next.reduce((sum, item) => sum + item.size, 0) + file.size
      if (total > MAX_ATTACHMENT_BYTES) {
        toast.error(t('compose.errTotalTooLarge', { size: '10MB' }))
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

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      size="lg"
      overlayClassName="items-start pt-[8vh]"
    >
      {(renderProps) => (
        <>
          <ModalHeader
            title={t('compose.title')}
            description={
              quota.data
                ? t('compose.quotaRemaining', {
                    remaining: quota.data.remaining,
                    limit: quota.data.limit,
                  })
                : t('compose.quotaLoading')
            }
            icon={RiSendPlaneLine}
          />
          <ModalBody className="flex flex-col gap-3">
            {!allowSend ? (
              <p className="rounded-lg border border-border-error-default bg-background-tertiary-default p-3 text-caption-1-regular text-text-error-primary">
                {t('compose.noSendPermission')}
              </p>
            ) : null}
            <Select
              label={t('compose.from')}
              placeholder={t('compose.selectFrom')}
              selectedKey={fromId}
              onSelectionChange={(key) => setFromId(String(key))}
              isDisabled={sendable.length === 0}
            >
              {sendable.map((item) => (
                <SelectItem key={item.id} id={item.id} textValue={item.address}>
                  {item.address}
                </SelectItem>
              ))}
            </Select>

            {sendable.length === 0 ? (
              <p className="rounded-lg bg-background-tertiary-default p-3 text-caption-1-regular text-text-secondary">
                {allowTempSend
                  ? t('compose.noSendMailbox')
                  : t('compose.noPermanentMailbox')}
              </p>
            ) : null}

            {draftRestored ? (
              <div className="flex flex-wrap items-center gap-2 text-caption-1-regular text-text-tertiary">
                <span>{t('compose.draftRestored')}</span>
                <button
                  type="button"
                  className="text-accent-700 hover:underline"
                  onClick={() => {
                    setTo('')
                    setCc('')
                    setShowCc(false)
                    setBcc('')
                    setShowBcc(false)
                    setSubject('')
                    setText('')
                    clearDraft()
                  }}
                >
                  {t('compose.clearDraft')}
                </button>
              </div>
            ) : null}

            <Input
              label={t('compose.to')}
              placeholder={t('compose.toPlaceholder')}
              value={to}
              onChange={setTo}
              inputDir="ltr"
              autoCorrect="off"
              spellCheck="false"
              isRequired
            />

            {showCc ? (
              <Input
                label={t('compose.cc')}
                placeholder={t('compose.ccPlaceholder')}
                value={cc}
                onChange={setCc}
                inputDir="ltr"
                autoCorrect="off"
                spellCheck="false"
              />
            ) : null}

            {showBcc ? (
              <Input
                label={t('compose.bcc')}
                placeholder={t('compose.bccPlaceholder')}
                value={bcc}
                onChange={setBcc}
                inputDir="ltr"
                autoCorrect="off"
                spellCheck="false"
              />
            ) : null}

            {!showCc || !showBcc ? (
              <div className="flex flex-wrap items-center gap-4">
                {!showCc ? (
                  <button
                    type="button"
                    className="w-fit text-caption-1-medium text-accent-700 hover:underline"
                    onClick={() => setShowCc(true)}
                  >
                    {t('compose.addCc')}
                  </button>
                ) : null}
                {!showBcc ? (
                  <button
                    type="button"
                    className="w-fit text-caption-1-medium text-accent-700 hover:underline"
                    onClick={() => setShowBcc(true)}
                  >
                    {t('compose.addBcc')}
                  </button>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="small"
                  variant="secondary"
                  leadingIcon={RiAttachment2}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={
                    attachments.length >= MAX_ATTACHMENTS ||
                    !allowSendAttachments
                  }
                >
                  {t('compose.addAttachment')}
                </Button>
                <span className="text-caption-1-regular text-text-tertiary">
                  {allowSendAttachments
                    ? t('compose.attachmentsHint', {
                        max: MAX_ATTACHMENTS,
                        size: '10MB',
                      })
                    : t('compose.attachmentsDisabled')}
                </span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="sr-only"
                onChange={(event) => {
                  void addFiles(event.target.files)
                  event.target.value = ''
                }}
              />
              {attachments.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center gap-2 rounded-lg border border-border-button-default px-2.5 py-1.5"
                >
                  <RiAttachment2
                    className="size-4 shrink-0 text-foreground-icon-quaternary"
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate text-caption-1-regular text-text-secondary">
                    {item.filename}
                  </span>
                  <span className="shrink-0 text-caption-1-regular text-text-tertiary">
                    {formatBytes(item.size)}
                  </span>
                  <IconButton
                    size="small"
                    icon={RiCloseLine}
                    aria-label={t('compose.removeAttachment', {
                      name: item.filename,
                    })}
                    onClick={() =>
                      setAttachments((current) =>
                        current.filter((file) => file.key !== item.key),
                      )
                    }
                  />
                </div>
              ))}
            </div>

            <Input
              label={t('compose.subject')}
              placeholder={t('compose.subjectPlaceholder')}
              value={subject}
              onChange={setSubject}
            />

            <ComposeBodyField
              mode={bodyMode}
              onModeChange={setBodyMode}
              value={text}
              onChange={setText}
            />
            {uncertain ? (
              <div className="rounded-lg border border-border-button-default bg-background-tertiary-default p-3">
                <p className="text-caption-1-medium text-text-primary">
                  {t('compose.statusPending')}
                </p>
                <p className="mt-1 text-caption-1-regular text-text-secondary">
                  {t('compose.statusHint')}
                </p>
                <p className="mt-2 break-all font-mono text-caption-1-regular text-text-tertiary">
                  {uncertain.key}
                </p>
                <div className="mt-2 flex items-center gap-3">
                  <Button
                    size="small"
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
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              {t('compose.cancel')}
            </Button>
            <Button
              leadingIcon={RiSendPlaneLine}
              onClick={submit}
              disabled={sending || sendable.length === 0 || !allowSend}
            >
              {sending ? t('compose.sending') : t('compose.send')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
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
