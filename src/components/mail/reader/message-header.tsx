import { useTranslation } from 'react-i18next'

import { Chip } from '#/components/base/badges/chip'

export function MessageHeader({
  subject,
  fromName,
  fromAddress,
  replyTo,
  to,
  cc,
  bcc,
  mailboxAddress,
  direction,
  attachmentCount,
}: {
  subject: string | null
  fromName: string | null
  fromAddress: string
  replyTo: string[]
  to: string[]
  cc: string[]
  bcc: string[]
  mailboxAddress: string
  direction: 'inbound' | 'outbound'
  attachmentCount: number
}) {
  const { t } = useTranslation('mail')
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-title-3-semibold text-text-primary">
        {subject || t('list.noSubject')}
      </h1>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption-1-regular text-text-tertiary">
        <span className="text-body-medium text-text-secondary">
          {fromName || fromAddress}
        </span>
        <span>&lt;{fromAddress}&gt;</span>
        {replyTo[0] && replyTo[0] !== fromAddress ? (
          <span>{t('reader.replyToLabel', { address: replyTo[0] })}</span>
        ) : null}
        {to.length > 0 ? (
          <span>{t('reader.toLabel', { addresses: to.join(', ') })}</span>
        ) : null}
        {cc.length > 0 ? (
          <span>{t('reader.ccLabel', { addresses: cc.join(', ') })}</span>
        ) : null}
        {direction === 'outbound' && bcc.length > 0 ? (
          <span>{t('reader.bccLabel', { addresses: bcc.join(', ') })}</span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip color="neutral">{mailboxAddress}</Chip>
        <Chip color="blue">
          {direction === 'inbound' ? t('reader.inbound') : t('reader.outbound')}
        </Chip>
        {attachmentCount > 0 ? (
          <Chip color="gray">
            {t('reader.attachmentsCount', { count: attachmentCount })}
          </Chip>
        ) : null}
      </div>
    </div>
  )
}
