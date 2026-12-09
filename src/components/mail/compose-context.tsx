import { createContext, useContext } from 'react'

export interface ComposeOptions {
  fromMailboxId?: string
  to?: string
  subject?: string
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
