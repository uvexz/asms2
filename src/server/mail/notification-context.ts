/**
 * ingest 在入库时已经持有的邮件/归属/正文摘要快照。
 * 传给 Telegram / pushoo 推送函数后，无需再按 messageId 回查 message+user 和 message_body。
 */
export interface InboundNotificationContext {
  messageId: string
  userId: string
  folder: 'inbox' | 'sent' | 'trash' | 'spam' | 'archive'
  kind: 'permanent' | 'temp' | 'agent'
  address: string
  fromName: string | null
  fromAddress: string
  subject: string | null
  snippet: string | null
  receivedAtMs: number
  banned: boolean | null
  emailVerified: boolean
  levelId: string | null
  mailboxLimit: number | null
  sendLimit: number | null
  /** 正文前 2000 字符，用于提取验证码 */
  bodyPrefix: string
}
