import { createFileRoute } from '@tanstack/react-router'

import { requireVerifiedUser } from '#/server/auth/guards'
import {
  acquireSseSlot,
  getSseConnectionStats,
  releaseSseSlot,
  replayUserEvents,
  subscribeUserEvents,
} from '#/server/events/bus'
import { isSseEnabled } from '#/server/events/config'
import { apiErrorResponse } from '#/server/mail/validation'

const MAX_PER_USER = 3
const MAX_TOTAL = 500
const HEARTBEAT_MS = 20_000

export const Route = createFileRoute('/api/events')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          if (!isSseEnabled()) {
            return Response.json(
              { ok: false, error: 'SSE 已关闭' },
              { status: 503 },
            )
          }

          const user = await requireVerifiedUser()
          if (!acquireSseSlot(user.id, MAX_PER_USER, MAX_TOTAL)) {
            return Response.json(
              { ok: false, error: '事件连接数已满' },
              { status: 429 },
            )
          }

          const encoder = new TextEncoder()
          const lastEventId =
            request.headers.get('last-event-id') ??
            new URL(request.url).searchParams.get('lastEventId')
          let closed = false
          let heartbeat: ReturnType<typeof setInterval> | null = null
          let unsubscribe: () => void = () => undefined

          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              const send = (chunk: string) => {
                if (closed) return
                try {
                  controller.enqueue(encoder.encode(chunk))
                } catch {
                  cleanup()
                }
              }

              function cleanup() {
                if (closed) return
                closed = true
                if (heartbeat) clearInterval(heartbeat)
                unsubscribe()
                releaseSseSlot(user.id)
                try {
                  controller.close()
                } catch {
                  // 已关闭
                }
              }

              send('retry: 3000\n\n')
              send(
                `event: ready\ndata: ${JSON.stringify({
                  userId: user.id,
                  connections: getSseConnectionStats(),
                })}\n\n`,
              )

              for (const event of replayUserEvents(user.id, lastEventId)) {
                send(
                  `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
                )
              }

              // 初始发送期间可能已被客户端取消：不要再注册订阅和定时器，
              // 否则会留下一个永远不被清理的心跳与监听器。
              if (closed || request.signal.aborted) {
                cleanup()
                return
              }

              unsubscribe = subscribeUserEvents(user.id, (event) => {
                send(
                  `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
                )
              })

              heartbeat = setInterval(() => send(': ping\n\n'), HEARTBEAT_MS)
              request.signal.addEventListener('abort', cleanup, { once: true })
            },
            cancel() {
              // ReadableStream 被客户端取消时同样要释放槽位
              if (heartbeat) clearInterval(heartbeat)
              unsubscribe()
              if (!closed) {
                closed = true
                releaseSseSlot(user.id)
              }
            },
          })

          return new Response(stream, {
            headers: {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'private, no-store',
              connection: 'keep-alive',
              'x-accel-buffering': 'no',
            },
          })
        } catch (error) {
          return apiErrorResponse(error)
        }
      },
    },
  },
})
