
import { Avatar } from '#/components/base/avatar/avatar'

/**
 * 落地页的图版。
 *
 * 每个图版都是真 DOM，不是截图：暗色模式跟着 token 一起翻，缩放不失真，
 * 也不额外增加图片请求。外壳统一为「灰底相框 + 白纸内页」两层，靠 1px
 * 细线分隔，不使用阴影。
 */

import { Frame } from './shared'

export function TelegramExhibit() {
  return (
    <Frame>
      <div className="grid md:grid-cols-[23rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-3 p-5 md:p-6">
          <div className="flex items-center gap-2 border-b border-separator-border pb-3">
            <Avatar size="sm" initials="A" />
            <span className="text-body-2-semibold text-text-primary">
              asms2 助手
            </span>
            <span className="text-caption-2-regular text-text-tertiary">
              私聊
            </span>
          </div>

          <div className="max-w-76 self-start rounded-2xl rounded-es-md border border-separator-border bg-background-secondary-default px-3 py-2.5">
            <p className="font-mono text-caption-2-regular text-text-tertiary">
              新邮件 · GitHub
            </p>
            <p className="mt-1 text-body-2-medium text-text-primary">
              请验证你的设备
            </p>
            <div className="mt-2 flex items-center justify-between gap-4 rounded-lg border border-separator-border bg-background-primary-default px-2.5 py-1.5">
              <span
                dir="ltr"
                className="text-start font-mono text-body-medium tracking-wider text-text-primary"
              >
                482 913
              </span>
              <span className="text-caption-2-regular text-text-tertiary">
                复制
              </span>
            </div>
          </div>

          <div className="self-end rounded-2xl rounded-ee-md bg-background-tertiary-default px-3 py-2 font-mono text-body-2-regular text-text-primary">
            /new temp
          </div>

          <div className="max-w-76 self-start rounded-2xl rounded-es-md border border-separator-border bg-background-secondary-default px-3 py-2.5">
            <p className="font-mono text-caption-2-regular text-text-tertiary">
              已创建
            </p>
            <p
              dir="ltr"
              className="mt-1 text-start font-mono text-body-2-medium text-text-primary"
            >
              temp-k7fq2m9x@mail.example.com
            </p>
            <p className="mt-1 text-caption-1-regular text-text-secondary">
              收到任意一封邮件即可永久保留。
            </p>
          </div>
        </div>

        <div className="border-t border-separator-border p-5 md:border-s md:border-t-0 md:p-6">
          <dl className="flex flex-col gap-3">
            {[
              {
                command: '/new [前缀]',
                note: '创建临时邮箱（不填前缀则随机生成）',
              },
              { command: '/list', note: '查看我的邮箱列表与未读数量' },
              { command: '/help', note: '查看全部可用命令与操作说明' },
            ].map((item) => (
              <div key={item.command}>
                <dt
                  dir="ltr"
                  className="text-start font-mono text-body-2-medium text-text-primary"
                >
                  {item.command}
                </dt>
                <dd className="mt-0.5 text-caption-1-regular text-text-secondary">
                  {item.note}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-caption-2-regular text-text-tertiary">
            仅支持私聊使用，群组内不响应
          </p>
        </div>
      </div>
    </Frame>
  )
}
