import { createFileRoute } from '@tanstack/react-router'
import { useInfiniteQuery } from '@tanstack/react-query'

import { MessageList } from '#/components/mail/message-list'
import { MessageReader } from '#/components/mail/message-reader'
import { mailboxesInfiniteQuery } from '#/lib/api'

export const Route = createFileRoute('/mail/$messageId')({
  component: MessageDetail,
})

function MessageDetail() {
  const { messageId } = Route.useParams()
  // 复用 MailShell 与 loader 预取的 mailboxesInfiniteQuery 缓存；refetchInterval 按
  // observer 各自计时，副 observer 必须关掉，否则详情页会多出一套全分页重取定时器。
  const mailboxQuery = useInfiniteQuery({
    ...mailboxesInfiniteQuery(),
    refetchInterval: false,
  })
  const mailboxes = mailboxQuery.data?.pages.flat() ?? []

  return (
    <>
      <MessageList selectedId={messageId} />
      <MessageReader messageId={messageId} mailboxes={mailboxes} />
    </>
  )
}
