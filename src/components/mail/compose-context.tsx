import { createContext, useContext } from 'react'

export interface ComposeOptions {
  fromMailboxId?: string
  to?: string
  cc?: string
  bcc?: string
  subject?: string
  /** 预填正文（回复引用 / 转发原文） */
  text?: string
  /** 回复的本站邮件 ID，用于会话归并 */
  inReplyTo?: string
}

export const ComposeContext = createContext<{
  openCompose: (options?: ComposeOptions) => void
}>({
  openCompose: () => undefined,
})

export function useCompose() {
  return useContext(ComposeContext)
}
