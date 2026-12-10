
import { StatusDot } from '#/components/base/badges/status-dot'

/**
 * 落地页的图版。
 *
 * 每个图版都是真 DOM，不是截图：暗色模式跟着 token 一起翻，缩放不失真，
 * 也不额外增加图片请求。外壳统一为「灰底相框 + 白纸内页」两层，靠 1px
 * 细线分隔，不使用阴影。
 */

import { Frame } from './shared'

const PROVIDERS = [
  { name: 'Resend', role: '发件 · 收件', key: 're_••••7f2a' },
  { name: 'AhaSend', role: '发件', key: 'ah_••••31c9' },
  { name: 'UnitPost', role: '发件', key: 'up_••••b08e' },
]

export function ProviderExhibit() {
  return (
    <Frame>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-separator-border px-5 py-3.5">
        <span
          dir="ltr"
          className="text-start font-mono text-body-2-medium text-text-primary"
        >
          mail.example.com
        </span>
        <StatusDot color="green" />
        <span className="text-caption-1-regular text-text-secondary">
          已验证
        </span>
        <span className="ms-auto hidden font-mono text-caption-2-regular text-text-tertiary sm:inline">
          收件已开启 · 发件已开启
        </span>
      </div>

      <table className="w-full border-collapse sm:table-fixed">
        <caption className="sr-only">域名绑定的服务商</caption>
        <thead>
          <tr className="text-caption-1-medium text-text-tertiary">
            <th
              scope="col"
              className="px-5 py-2 text-start font-normal sm:w-[32%]"
            >
              服务商
            </th>
            <th
              scope="col"
              className="px-2 py-2 text-start font-normal sm:w-[26%]"
            >
              用途
            </th>
            <th
              scope="col"
              className="hidden px-2 py-2 text-start font-normal sm:table-cell sm:w-[28%]"
            >
              Key
            </th>
            <th
              scope="col"
              className="px-5 py-2 text-end font-normal sm:w-[14%]"
            >
              状态
            </th>
          </tr>
        </thead>
        <tbody>
          {PROVIDERS.map((provider) => (
            <tr
              key={provider.name}
              className="border-t border-separator-border"
            >
              <td className="px-5 py-3 text-body-2-medium text-text-primary">
                {provider.name}
              </td>
              <td className="px-2 py-3 text-body-2-regular text-text-secondary">
                {provider.role}
              </td>
              <td
                dir="ltr"
                className="hidden px-2 py-3 text-start font-mono text-caption-1-regular text-text-secondary sm:table-cell"
              >
                {provider.key}
              </td>
              <td className="px-5 py-3 text-end">
                <span className="inline-flex items-center gap-1.5 text-caption-1-regular text-text-secondary">
                  <StatusDot color="green" />
                  已连接
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Frame>
  )
}
