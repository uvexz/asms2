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
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-title-3-semibold text-text-primary">
        {subject || '(无主题)'}
      </h1>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption-1-regular text-text-tertiary">
        <span className="text-body-medium text-text-secondary">
          {fromName || fromAddress}
        </span>
        <span>&lt;{fromAddress}&gt;</span>
        {replyTo[0] && replyTo[0] !== fromAddress ? (
          <span>回复至 {replyTo[0]}</span>
        ) : null}
        {to.length > 0 ? <span>发给 {to.join(', ')}</span> : null}
        {cc.length > 0 ? <span>抄送 {cc.join(', ')}</span> : null}
        {direction === 'outbound' && bcc.length > 0 ? (
          <span>密送 {bcc.join(', ')}</span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip color="neutral">{mailboxAddress}</Chip>
        <Chip color="blue">{direction === 'inbound' ? '收件' : '发件'}</Chip>
        {attachmentCount > 0 ? (
          <Chip color="gray">{attachmentCount} 个附件</Chip>
        ) : null}
      </div>
    </div>
  )
}
