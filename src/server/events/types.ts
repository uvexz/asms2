export type UserEvent =
  | {
      id: string
      type: 'mail.received'
      at: number
      messageId: string
      mailboxId: string
    }
  | { id: string; type: 'mail.changed'; at: number; messageId: string }
  | { id: string; type: 'mailbox.changed'; at: number; mailboxId: string }
  | {
      id: string
      type: 'send.changed'
      at: number
      requestId: string
      status: string
    }

export type UserEventInput =
  | Omit<Extract<UserEvent, { type: 'mail.received' }>, 'id' | 'at'>
  | Omit<Extract<UserEvent, { type: 'mail.changed' }>, 'id' | 'at'>
  | Omit<Extract<UserEvent, { type: 'mailbox.changed' }>, 'id' | 'at'>
  | Omit<Extract<UserEvent, { type: 'send.changed' }>, 'id' | 'at'>
