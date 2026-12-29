import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { requestMailRefresh } from '#/components/mail/refresh-bus'
import { subscribeServerEvents } from '#/lib/events'
import { queryKeys } from '#/lib/query-keys'

/** 把 SSE 事件映射到现有的 query 失效/首页刷新，不把事件当数据源。 */
export function useMailEvents(enabled = true) {
  const queryClient = useQueryClient()

  useEffect(() => {
    return subscribeServerEvents((event) => {
      if (event.type === 'mail.received') {
        requestMailRefresh()
        void queryClient.invalidateQueries({ queryKey: queryKeys.mailboxes })
        void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
        return
      }

      if (event.type === 'mail.changed') {
        requestMailRefresh()
        void queryClient.invalidateQueries({
          queryKey: queryKeys.message.detail(event.messageId),
        })
        void queryClient.invalidateQueries({
          queryKey: queryKeys.message.thread(event.messageId),
        })
        void queryClient.invalidateQueries({ queryKey: queryKeys.mailboxes })
        return
      }

      if (event.type === 'mailbox.changed') {
        requestMailRefresh()
        void queryClient.invalidateQueries({ queryKey: queryKeys.mailboxes })
        void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
        return
      }

      // 剩下的只能是 send.changed：别的标签页 / API / Telegram 发信后，
      // Sent 列表与配额也要跟着刷新，不能只失效待确认列表。
      requestMailRefresh()
      void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
      void queryClient.invalidateQueries({
        queryKey: queryKeys.uncertainSends,
      })
    }, enabled)
  }, [queryClient, enabled])
}
