import { useTranslation } from 'react-i18next'

import { Chip } from '#/components/base/badges/chip'
import type { ChipColor } from '#/components/base/badges/chip'
import { Button } from '#/components/base/buttons/button'
import {
  Drawer,
  DrawerBody,
  DrawerFooter,
  DrawerHeader,
} from '#/components/base/drawer/drawer'
import { KeyValue } from '#/components/application/ui/page-section'
import { adminListWebhookEventsFn } from '#/server/fns/admin'
import { formatBytes, formatDateTime, unwrap } from '#/lib/api'
import {
  formatWebhookPayloadText,
} from '#/lib/webhook-log'
import type { WebhookOutcome } from '#/lib/webhook-log'
import type { Translate, TranslationKey } from '#/i18n/types'

export type WebhookStatusFilter =
  | 'received'
  | 'processed'
  | 'ignored'
  | 'failed'

export async function loadWebhookEventLogs(
  offset: number,
  status?: WebhookStatusFilter,
) {
  return unwrap(
    await adminListWebhookEventsFn({
      data: { limit: 50, offset, ...(status ? { status } : {}) },
    }),
  )
}

export type WebhookLogRow = Awaited<
  ReturnType<typeof loadWebhookEventLogs>
>['rows'][number]

export const WEBHOOK_STATUS_KEYS: Partial<
  Record<string, TranslationKey<'admin'>>
> = {
  processed: 'logs.webhookProcessed',
  failed: 'logs.webhookFailed',
  ignored: 'logs.webhookIgnored',
  received: 'logs.webhookReceived',
}

const WEBHOOK_STATUS_COLORS: Record<string, ChipColor> = {
  processed: 'lime',
  failed: 'rose',
  ignored: 'yellow',
  received: 'blue',
}

const KIND_KEYS: Record<WebhookLogRow['summary']['kind'], TranslationKey<'admin'>> = {
  inbound: 'logs.webhookKindInbound',
  status: 'logs.webhookKindStatus',
  ignored: 'logs.webhookKindIgnored',
  oversize: 'logs.webhookKindOversize',
  unknown: 'logs.webhookKindUnknown',
}

const MAIL_STATUS_KEYS: Partial<Record<string, TranslationKey<'admin'>>> = {
  sent: 'logs.webhookMailSent',
  delivered: 'logs.webhookMailDelivered',
  bounced: 'logs.webhookMailBounced',
  complained: 'logs.webhookMailComplained',
  failed: 'logs.webhookMailFailed',
  suppressed: 'logs.webhookMailSuppressed',
}

const UNROUTED_REASON_KEYS: Partial<Record<string, TranslationKey<'admin'>>> = {
  unknown: 'logs.reasonUnknown',
  expired: 'logs.reasonExpired',
  domain_disabled: 'logs.reasonDomainDisabled',
  mailbox_disabled: 'logs.reasonMailboxDisabled',
  account_disabled: 'logs.reasonAccountDisabled',
  provider_mismatch: 'logs.reasonProviderMismatch',
  blocked: 'logs.reasonBlocked',
  spam: 'logs.reasonSpam',
}

export function webhookStatusColor(status: string): ChipColor {
  return WEBHOOK_STATUS_COLORS[status] ?? 'gray'
}

export function webhookStatusLabel(status: string, t: Translate<'admin'>) {
  const key = WEBHOOK_STATUS_KEYS[status]
  return key ? t(key) : status
}

export function webhookMailStatusLabel(
  status: string | null | undefined,
  t: Translate<'admin'>,
) {
  if (!status) return '—'
  const key = MAIL_STATUS_KEYS[status]
  return key ? t(key) : status
}

function unroutedReasonLabel(reason: string, t: Translate<'admin'>) {
  const key = UNROUTED_REASON_KEYS[reason]
  return key ? t(key) : reason
}

export function webhookKindLabel(
  kind: WebhookLogRow['summary']['kind'],
  t: Translate<'admin'>,
) {
  return t(KIND_KEYS[kind])
}

/** 处理结果的人话描述（列表与抽屉共用） */
export function webhookOutcomeText(
  row: Pick<WebhookLogRow, 'outcome' | 'status' | 'error' | 'summary'>,
  t: Translate<'admin'>,
): string {
  const outcome: WebhookOutcome | null = row.outcome
  if (outcome) {
    switch (outcome.status) {
      case 'stored':
        return t('logs.webhookOutcomeStored', { id: outcome.messageId })
      case 'unrouted':
        return t('logs.webhookOutcomeUnrouted', {
          reason: unroutedReasonLabel(outcome.reason, t),
        })
      case 'duplicate':
        return t('logs.webhookOutcomeDuplicate')
      case 'updated':
        return t('logs.webhookOutcomeStatusUpdated', {
          status: webhookMailStatusLabel(outcome.mailStatus, t),
        })
      case 'exists':
        return t('logs.webhookOutcomeStatusExists', {
          status: webhookMailStatusLabel(outcome.mailStatus, t),
        })
      case 'ignored':
        if (outcome.reason === 'message_not_found') {
          return t('logs.webhookOutcomeMessageNotFound')
        }
        if (outcome.reason === 'retry_exhausted') {
          return t('logs.webhookOutcomeRetryExhausted')
        }
        return t('logs.webhookOutcomeEventIgnored')
    }
  }
  if (row.error === 'payload_too_large' || row.summary.kind === 'oversize') {
    return t('logs.webhookOutcomePayloadTooLarge')
  }
  if (row.status === 'failed') {
    return t('logs.webhookOutcomeFailed')
  }
  if (row.status === 'received') {
    return t('logs.webhookOutcomeInProgress')
  }
  return row.error ?? t('logs.notRecorded')
}

export function formatDuration(ms: number): string {
  const safe = Math.max(0, Math.round(ms))
  return safe < 1000 ? `${safe} ms` : `${(safe / 1000).toFixed(1)} s`
}

function SectionTitle({ children }: { children: string }) {
  return (
    <h3 className="text-title-3-medium text-text-primary">{children}</h3>
  )
}

export function WebhookEventDrawer({
  event,
  isOpen,
  onClose,
}: {
  event: WebhookLogRow | null
  isOpen: boolean
  onClose: () => void
}) {
  const { t, i18n } = useTranslation('admin')

  return (
    <Drawer
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      placement="end"
      size="lg"
      aria-label={t('logs.webhookDetailTitle')}
    >
      <DrawerHeader
        title={t('logs.webhookDetailTitle')}
        description={event ? event.type : undefined}
      />
      <DrawerBody>
        {event ? (
          <div className="flex flex-col gap-6 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <Chip color={webhookStatusColor(event.status)}>
                {webhookStatusLabel(event.status, t)}
              </Chip>
              <Chip variant="caption" color="gray">
                {webhookKindLabel(event.summary.kind, t)}
              </Chip>
              {event.providerLabel || event.providerKind ? (
                <Chip variant="caption" color="blue">
                  {event.providerLabel || event.providerKind}
                </Chip>
              ) : null}
            </div>

            <section className="flex flex-col gap-1">
              <SectionTitle>{t('logs.webhookSectionResult')}</SectionTitle>
              <div className="rounded-2xl border border-border-button-default bg-background-secondary-default px-3 py-2">
                <KeyValue
                  label={t('logs.webhookOutcomeLabel')}
                  value={webhookOutcomeText(event, t)}
                />
                {event.error ? (
                  <KeyValue
                    label={t('logs.webhookError')}
                    value={
                      <span className="text-text-error-primary">
                        {event.error}
                      </span>
                    }
                  />
                ) : null}
                <KeyValue
                  label={t('logs.webhookAttempts')}
                  value={t('logs.webhookAttemptsValue', {
                    count: event.attempts,
                  })}
                />
                <KeyValue
                  label={t('logs.webhookReceivedAt')}
                  value={formatDateTime(event.receivedAt, i18n.language)}
                />
                <KeyValue
                  label={t('logs.webhookProcessedAt')}
                  value={
                    event.processedAt
                      ? formatDateTime(event.processedAt, i18n.language)
                      : '—'
                  }
                />
                <KeyValue
                  label={t('logs.webhookDuration')}
                  value={
                    event.processedAt
                      ? formatDuration(event.processedAt - event.receivedAt)
                      : '—'
                  }
                />
              </div>
            </section>

            <section className="flex flex-col gap-1">
              <SectionTitle>{t('logs.webhookSectionSource')}</SectionTitle>
              <div className="rounded-2xl border border-border-button-default px-3 py-2">
                <KeyValue
                  label={t('logs.webhookEventType')}
                  value={<span dir="ltr">{event.type}</span>}
                />
                <KeyValue
                  label={t('logs.webhookEventKind')}
                  value={webhookKindLabel(event.summary.kind, t)}
                />
                <KeyValue
                  label={t('logs.webhookProvider')}
                  value={
                    event.providerLabel
                      ? `${event.providerLabel}${
                          event.providerKind
                            ? ` (${event.providerKind})`
                            : ''
                        }`
                      : (event.providerKind ?? '—')
                  }
                />
                <KeyValue
                  label={t('logs.webhookEndpoint')}
                  value={event.endpointLabel ?? '—'}
                />
                <KeyValue
                  label={t('logs.webhookEndpointId')}
                  value={<span dir="ltr">{event.endpointId}</span>}
                />
                <KeyValue
                  label={t('logs.webhookProviderEventId')}
                  value={<span dir="ltr">{event.providerEventId}</span>}
                />
                <KeyValue
                  label={t('logs.webhookRecordId')}
                  value={<span dir="ltr">{event.id}</span>}
                />
              </div>
            </section>

            <EventSummarySection event={event} />

            <section className="flex flex-col gap-2">
              <div className="flex flex-col gap-0.5">
                <SectionTitle>{t('logs.webhookSectionPayload')}</SectionTitle>
                <p className="text-caption-1-regular text-text-tertiary">
                  {t('logs.webhookPayloadHint')}
                </p>
              </div>
              <PayloadSnapshot raw={event.payloadJson} />
            </section>
          </div>
        ) : null}
      </DrawerBody>
      <DrawerFooter>
        <Button variant="secondary" onClick={onClose}>
          {t('logs.webhookClose')}
        </Button>
      </DrawerFooter>
    </Drawer>
  )
}

function PayloadSnapshot({ raw }: { raw: string | null }) {
  const { t } = useTranslation('admin')
  const text = formatWebhookPayloadText(raw)
  if (!text) {
    return (
      <p className="text-caption-1-regular text-text-tertiary">
        {t('logs.notRecorded')}
      </p>
    )
  }
  return (
    <pre
      className="max-h-80 overflow-auto rounded-xl border border-border-button-default bg-background-secondary-default p-3 font-mono text-caption-2-regular text-text-secondary"
      dir="ltr"
    >
      {text}
    </pre>
  )
}

function EventSummarySection({ event }: { event: WebhookLogRow }) {
  const { t } = useTranslation('admin')
  const { summary } = event

  if (summary.kind === 'inbound') {
    return (
      <section className="flex flex-col gap-1">
        <SectionTitle>{t('logs.webhookSectionSummary')}</SectionTitle>
        <div className="rounded-2xl border border-border-button-default px-3 py-2">
          <KeyValue label={t('logs.webhookFrom')} value={summary.from ?? '—'} />
          <KeyValue
            label={t('logs.webhookTo')}
            value={summary.to.length > 0 ? summary.to.join(', ') : '—'}
          />
          {summary.cc.length > 0 ? (
            <KeyValue label={t('logs.webhookCc')} value={summary.cc.join(', ')} />
          ) : null}
          {summary.bcc.length > 0 ? (
            <KeyValue
              label={t('logs.webhookBcc')}
              value={summary.bcc.join(', ')}
            />
          ) : null}
          <KeyValue
            label={t('logs.webhookSubject')}
            value={summary.subject || t('logs.noSubject')}
          />
          <KeyValue
            label={t('logs.webhookProviderMessageId')}
            value={
              summary.providerMessageId ? (
                <span dir="ltr">{summary.providerMessageId}</span>
              ) : (
                '—'
              )
            }
          />
          <KeyValue
            label={t('logs.webhookBodyCharsLabel')}
            value={t('logs.webhookBodyChars', {
              html: summary.htmlChars ?? 0,
              text: summary.textChars ?? 0,
            })}
          />
          <KeyValue
            label={t('logs.webhookAttachmentCountLabel')}
            value={t('logs.webhookAttachmentCount', {
              count: summary.attachmentCount,
            })}
          />
        </div>
        {summary.attachments.length > 0 ? (
          <ul className="mt-1 flex flex-col gap-1">
            {summary.attachments.map((file, index) => (
              <li
                key={`${file.filename ?? 'file'}-${index}`}
                className="rounded-lg bg-background-secondary-default px-2.5 py-1.5 text-caption-1-regular text-text-secondary"
              >
                <span className="text-text-primary">
                  {file.filename || t('logs.notRecorded')}
                </span>
                {file.contentType ? ` · ${file.contentType}` : ''}
                {file.size !== null ? ` · ${formatBytes(file.size)}` : ''}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    )
  }

  if (summary.kind === 'status') {
    return (
      <section className="flex flex-col gap-1">
        <SectionTitle>{t('logs.webhookSectionSummary')}</SectionTitle>
        <div className="rounded-2xl border border-border-button-default px-3 py-2">
          <KeyValue
            label={t('logs.webhookProviderMessageId')}
            value={
              summary.providerMessageId ? (
                <span dir="ltr">{summary.providerMessageId}</span>
              ) : (
                '—'
              )
            }
          />
          <KeyValue
            label={t('logs.webhookMailStatusLabel')}
            value={webhookMailStatusLabel(summary.mailStatus, t)}
          />
        </div>
      </section>
    )
  }

  if (summary.kind === 'oversize') {
    return (
      <section className="flex flex-col gap-1">
        <SectionTitle>{t('logs.webhookSectionSummary')}</SectionTitle>
        <div className="rounded-2xl border border-border-button-default px-3 py-2">
          <KeyValue
            label={t('logs.webhookContentLength')}
            value={
              summary.contentLength !== null
                ? formatBytes(summary.contentLength)
                : '—'
            }
          />
        </div>
      </section>
    )
  }

  if (summary.kind === 'ignored') {
    return (
      <section className="flex flex-col gap-1">
        <SectionTitle>{t('logs.webhookSectionSummary')}</SectionTitle>
        <div className="rounded-2xl border border-border-button-default px-3 py-2">
          <KeyValue
            label={t('logs.webhookPayloadTopKeys')}
            value={
              summary.dataKeys.length > 0
                ? summary.dataKeys.join(', ')
                : t('logs.notRecorded')
            }
          />
        </div>
      </section>
    )
  }

  return null
}
