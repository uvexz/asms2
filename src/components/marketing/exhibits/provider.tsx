import { useTranslation } from 'react-i18next'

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
  { name: 'Resend', role: 'Send · Receive', key: 're_••••7f2a' },
  { name: 'AhaSend', role: 'Send', key: 'ah_••••31c9' },
  { name: 'UnitPost', role: 'Send', key: 'up_••••b08e' },
]

export function ProviderExhibit() {
  const { t } = useTranslation('marketing')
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
          {t('exhibits.verified')}
        </span>
        <span className="ms-auto hidden font-mono text-caption-2-regular text-text-tertiary sm:inline">
          {t('exhibits.receiveSendOn')}
        </span>
      </div>

      <table className="w-full border-collapse sm:table-fixed">
        <caption className="sr-only">{t('exhibits.providerCaption')}</caption>
        <thead>
          <tr className="text-caption-1-medium text-text-tertiary">
            <th
              scope="col"
              className="px-5 py-2 text-start font-normal sm:w-[32%]"
            >
              {t('exhibits.providerName')}
            </th>
            <th
              scope="col"
              className="px-2 py-2 text-start font-normal sm:w-[26%]"
            >
              {t('exhibits.providerUsage')}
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
              {t('exhibits.providerStatus')}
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
                  {t('exhibits.connected')}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Frame>
  )
}
