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
  if (retry >= 6) return
  const delay = Math.min(30_000, 1_000 * 2 ** retry) + Math.random() * 500
  retry += 1
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, delay)
}

function connect() {
  if (typeof window === 'undefined' || !('EventSource' in window)) return
  if (source || document.visibilityState === 'hidden') return

  source = new EventSource('/api/events')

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

export function subscribeServerEvents(listener: Listener): () => void {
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
