import { logError } from '#/server/errors'

import { isSseEnabled } from './config'
import type { UserEvent, UserEventInput } from './types'

type Listener = (event: UserEvent) => void

const subscribers = new Map<string, Set<Listener>>()
const buffers = new Map<string, UserEvent[]>()
const connectionCounts = new Map<string, number>()
const MAX_BUFFER_EVENTS = 100
const MAX_BUFFER_USERS = 1_000
let totalConnections = 0
let sequence = 0

function nextId(): string {
  sequence += 1
  return `${Date.now().toString(36)}-${sequence.toString(36)}`
}

function bufferFor(userId: string): UserEvent[] {
  let list = buffers.get(userId)
  if (!list) {
    list = []
    buffers.set(userId, list)
    if (buffers.size > MAX_BUFFER_USERS) {
      const oldest = buffers.keys().next().value
      if (oldest) buffers.delete(oldest)
    }
  }
  return list
}

/** 只做「有新数据了」的通知，失败绝不影响业务主流程。 */
export function publishUserEvent(userId: string, input: UserEventInput): void {
  // SSE 关闭时没人能消费实时推送或重放缓冲，直接短路，避免白留内存与事件分配。
  if (!isSseEnabled()) return
  const event = { ...input, id: nextId(), at: Date.now() }
  const buffer = bufferFor(userId)
  buffer.push(event)
  if (buffer.length > MAX_BUFFER_EVENTS)
    buffer.splice(0, buffer.length - MAX_BUFFER_EVENTS)

  const listeners = subscribers.get(userId)
  if (!listeners) return
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (error) {
      logError('[events] listener failed:', error)
    }
  }
}

export function subscribeUserEvents(
  userId: string,
  listener: Listener,
): () => void {
  let set = subscribers.get(userId)
  if (!set) {
    set = new Set()
    subscribers.set(userId, set)
  }
  set.add(listener)
  return () => {
    const current = subscribers.get(userId)
    if (!current) return
    current.delete(listener)
    if (current.size === 0) subscribers.delete(userId)
  }
}

/** 断线重连时尽量补发；找不到锚点就不补，客户端靠轮询兜底。 */
export function replayUserEvents(
  userId: string,
  lastEventId: string | null,
): UserEvent[] {
  if (!lastEventId) return []
  const buffer = buffers.get(userId)
  if (!buffer) return []
  const index = buffer.findIndex((event) => event.id === lastEventId)
  return index >= 0 ? buffer.slice(index + 1) : []
}

export function acquireSseSlot(
  userId: string,
  maxPerUser: number,
  maxTotal: number,
): boolean {
  const current = connectionCounts.get(userId) ?? 0
  if (current >= maxPerUser || totalConnections >= maxTotal) return false
  connectionCounts.set(userId, current + 1)
  totalConnections += 1
  return true
}

export function releaseSseSlot(userId: string): void {
  const current = connectionCounts.get(userId) ?? 0
  if (current <= 1) connectionCounts.delete(userId)
  else connectionCounts.set(userId, current - 1)
  totalConnections = Math.max(0, totalConnections - 1)
}

export function getSseConnectionStats(): {
  total: number
  users: number
} {
  return { total: totalConnections, users: connectionCounts.size }
}

/** 测试用：清空订阅、缓冲和连接计数。 */
export function resetEventBusForTests(): void {
  subscribers.clear()
  buffers.clear()
  connectionCounts.clear()
  totalConnections = 0
  sequence = 0
}
