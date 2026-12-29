import { useSyncExternalStore } from 'react'

import type { UserEvent } from '#/server/events/types'

type Listener = (event: UserEvent) => void

const EVENT_TYPES = [
  'mail.received',
  'mail.changed',
  'mailbox.changed',
  'send.changed',
] as const

const listeners = new Set<Listener>()
const stateListeners = new Set<() => void>()
const seenIds = new Set<string>()
const SEEN_LIMIT = 200

let source: EventSource | null = null
let connected = false
let retry = 0
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let visibilityBound = false
let lastEventId: string | null = null

function setConnected(value: boolean) {
  if (connected === value) return
  connected = value
  for (const listener of stateListeners) listener()
}

function remember(id: string): boolean {
  if (!id) return true
  if (seenIds.has(id)) return false
  seenIds.add(id)
  if (seenIds.size > SEEN_LIMIT) {
    const oldest = seenIds.values().next().value
    if (oldest) seenIds.delete(oldest)
  }
  return true
}

function dispatch(event: UserEvent) {
  if (!remember(event.id)) return
  if (event.id) lastEventId = event.id
  for (const listener of listeners) {
    try {
      listener(event)
    } catch {
      // 单个订阅者失败不能影响其它订阅者
    }
  }
}

function scheduleReconnect() {
  if (listeners.size === 0 || reconnectTimer) return
  const delay = Math.min(30_000, 1_000 * 2 ** retry) + Math.random() * 500
  // 保留有限退避后继续重试：永久放弃会让断线后的标签页再也收不到实时事件，
  // 只能等轮询或手动刷新。
  retry = Math.min(retry + 1, 6)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, delay)
}

function connect() {
  if (listeners.size === 0) return
  if (typeof window === 'undefined' || !('EventSource' in window)) return
  if (source || document.visibilityState === 'hidden') return

  const url = lastEventId
    ? `/api/events?lastEventId=${encodeURIComponent(lastEventId)}`
    : '/api/events'
  source = new EventSource(url)

  source.onopen = () => {
    retry = 0
    setConnected(true)
  }

  for (const type of EVENT_TYPES) {
    source.addEventListener(type, (raw) => {
      try {
        const event = JSON.parse(raw.data) as UserEvent
        dispatch(event)
      } catch {
        // 坏事件忽略
      }
    })
  }

  source.onerror = () => {
    setConnected(false)
    source?.close()
    source = null
    scheduleReconnect()
  }
}

function close() {
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimer = null
  source?.close()
  source = null
  setConnected(false)
}

function bindVisibility() {
  if (visibilityBound || typeof document === 'undefined') return
  visibilityBound = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      close()
      return
    }
    // 回到前台先补一次连接；请求刷新由 use-mail-events 负责
    retry = 0
    connect()
  })
}

export function subscribeServerEvents(
  listener: Listener,
  enabled = true,
): () => void {
  // SSE 关闭时完全不构造 EventSource，也就不会触发 onerror 重连循环。
  if (!enabled) return () => undefined
  listeners.add(listener)
  bindVisibility()
  connect()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) close()
  }
}

export function useEventConnection(): boolean {
  return useSyncExternalStore(
    (callback) => {
      stateListeners.add(callback)
      return () => stateListeners.delete(callback)
    },
    () => connected,
    () => false,
  )
}
