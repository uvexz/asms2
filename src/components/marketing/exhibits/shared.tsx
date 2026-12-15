import type { ReactNode } from 'react'
import { RiDeleteBinLine, RiInboxLine, RiMailSendLine, RiSpam2Line } from '@remixicon/react'


/**
 * 落地页的图版。
 *
 * 每个图版都是真 DOM，不是截图：暗色模式跟着 token 一起翻，缩放不失真，
 * 也不额外增加图片请求。外壳统一为「灰底相框 + 白纸内页」两层，靠 1px
 * 细线分隔，不使用阴影。
 */

export function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-3xl border border-separator-border bg-background-secondary-default p-2">
      <div className="overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default">
        {children}
      </div>
    </div>
  )
}

export const MAILBOXES = [
  { prefix: 'k7fq2m9x', kind: 'Alias', unread: 3, active: true },
  { prefix: 'hello', kind: 'Main', unread: 1, active: false },
  { prefix: 'studio', kind: 'Main', unread: 0, active: false },
]

export const FOLDERS = [
  { label: 'Inbox', count: 4, icon: RiInboxLine, active: true },
  { label: 'Sent', count: 0, icon: RiMailSendLine, active: false },
  { label: 'Spam', count: 0, icon: RiSpam2Line, active: false },
  { label: 'Trash', count: 0, icon: RiDeleteBinLine, active: false },
]

export const MESSAGES = [
  {
    from: 'GitHub',
    initial: 'G',
    subject: 'Verify your device',
    snippet: 'Your verification code is 482 913; valid for 10 minutes.',
    time: '09:41',
    unread: true,
  },
  {
    from: 'Linear',
    initial: 'L',
    subject: 'Weekly digest · Week 46',
    snippet: 'The team closed 12 issues this week.',
    time: '09:12',
    unread: true,
  },
  {
    from: 'Vercel',
    initial: 'V',
    subject: 'Deployment succeeded: asms2',
    snippet: 'Production deployed in 42 seconds.',
    time: 'Yesterday',
    unread: false,
  },
  {
    from: 'Stripe',
    initial: 'S',
    subject: 'November invoice ready',
    snippet: 'This period is paid; no action needed.',
    time: 'Yesterday',
    unread: false,
  },
  {
    from: 'Sentry',
    initial: 'S',
    subject: 'New issue: TypeError in worker',
    snippet: 'sweep cron failed twice in the past hour.',
    time: 'Yesterday',
    unread: false,
  },
  {
    from: 'Figma',
    initial: 'F',
    subject: 'New reply in comments',
    snippet: '“Inbox empty state” got 2 new comments.',
    time: 'Monday',
    unread: false,
  },
]

