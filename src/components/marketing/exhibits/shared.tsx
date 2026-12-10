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
  { prefix: 'k7fq2m9x', kind: '临时', unread: 3, active: true },
  { prefix: 'hello', kind: '长期', unread: 1, active: false },
  { prefix: 'studio', kind: '长期', unread: 0, active: false },
]

export const FOLDERS = [
  { label: '收件箱', count: 4, icon: RiInboxLine, active: true },
  { label: '已发送', count: 0, icon: RiMailSendLine, active: false },
  { label: '垃圾邮件', count: 0, icon: RiSpam2Line, active: false },
  { label: '回收站', count: 0, icon: RiDeleteBinLine, active: false },
]

export const MESSAGES = [
  {
    from: 'GitHub',
    initial: 'G',
    subject: '请验证你的设备',
    snippet: '你的验证码是 482 913，10 分钟内有效。',
    time: '09:41',
    unread: true,
  },
  {
    from: 'Linear',
    initial: 'L',
    subject: '每周摘要 · 第 46 周',
    snippet: '团队本周关闭了 12 个 issue。',
    time: '09:12',
    unread: true,
  },
  {
    from: 'Vercel',
    initial: 'V',
    subject: '部署成功：asms2',
    snippet: 'Production 已在 42 秒内完成部署。',
    time: '昨天',
    unread: false,
  },
  {
    from: 'Stripe',
    initial: 'S',
    subject: '11 月发票已生成',
    snippet: '本期账单已结清，无需操作。',
    time: '昨天',
    unread: false,
  },
  {
    from: 'Sentry',
    initial: 'S',
    subject: '新问题：TypeError in worker',
    snippet: 'sweep cron 在过去一小时失败了 2 次。',
    time: '昨天',
    unread: false,
  },
  {
    from: 'Figma',
    initial: 'F',
    subject: '评论区有新回复',
    snippet: '「收件箱空状态」这条有了 2 条新评论。',
    time: '周一',
    unread: false,
  },
]

