/** 跨组件唤起 MailShell 的轻量事件；避免把 ComposeContext 提升到全局。 */
export const OPEN_COMPOSE_EVENT = 'asms2:open-compose'
export const CREATE_MAILBOX_EVENT = 'asms2:create-mailbox'
export const OPEN_MAILBOX_PALETTE_EVENT = 'asms2:open-mailbox-palette'

export type MailIntent = 'compose' | 'create-mailbox'

/**
 * 跨路由的待执行意图。
 *
 * 命令面板从设置页跳到 /mail 时，MailShell 要等 loader 完成才挂载；
 * 固定 80ms 的 window 事件会错过监听器。把意图放在模块变量里，
 * MailShell 挂载时消费一次即可。
 */
let pendingIntent: MailIntent | null = null

export function requestMailIntent(intent: MailIntent): void {
  pendingIntent = intent
}

export function consumeMailIntent(): MailIntent | null {
  const value = pendingIntent
  pendingIntent = null
  return value
}
