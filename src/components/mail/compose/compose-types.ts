/** 写信正文格式：Markdown 源码或纯文本。 */
export type ComposeBodyMode = 'markdown' | 'plain'

/** 打开写信窗口时的初始值；回复/转发与本机草稿共用同一份形状。 */
export interface ComposeSeed {
  /** 恢复自本机草稿时显示提示，并把草稿 id 当作窗口 id。 */
  restored?: boolean
  fromId?: string
  to?: string
  cc?: string
  bcc?: string
  subject?: string
  text?: string
  mode?: ComposeBodyMode
  inReplyTo?: string
}

/** 存在 localStorage 里的草稿。附件内容不落本机。 */
export interface StoredComposeDraft extends ComposeSeed {
  id: string
  updatedAt: number
}
