import { useTranslation } from 'react-i18next'


/**
 * 落地页的图版。
 *
 * 每个图版都是真 DOM，不是截图：暗色模式跟着 token 一起翻，缩放不失真，
 * 也不额外增加图片{t('exhibits.apiRequest')}。外壳统一为「灰底相框 + 白纸内页」两层，靠 1px
 * 细线分隔，不使用阴影。
 */

import { Frame } from './shared'

export function ApiExhibit() {
  const { t } = useTranslation('marketing')
  return (
    <Frame>
      <div className="grid lg:grid-cols-[1.15fr_1fr]">
        <div className="border-b border-separator-border lg:border-e lg:border-b-0">
          <div className="flex items-center justify-between gap-3 border-b border-separator-border px-4 py-2">
            <span
              dir="ltr"
              className="text-start font-mono text-caption-2-regular text-text-tertiary"
            >
              POST /api/v1/mailboxes
            </span>
            <span className="font-mono text-caption-2-regular text-text-tertiary">
              {t('exhibits.apiRequest')}
            </span>
          </div>
          <pre
            dir="ltr"
            className="overflow-x-auto p-4 text-start font-mono text-caption-2-regular text-text-secondary lg:text-body-2-regular"
          >
            <code>{`SITE=https://mail.example.com

curl -X POST $SITE/api/v1/mailboxes \\
  -H "x-api-key: asms_••••7f2a" \\
  -d '{"kind":"temp","localPart":"k7fq2m9x"}'`}</code>
          </pre>
        </div>

        <div>
          <div className="flex items-center justify-between gap-3 border-b border-separator-border px-4 py-2">
            <span
              dir="ltr"
              className="text-start font-mono text-caption-2-regular text-text-tertiary"
            >
              201 Created
            </span>
            <span className="font-mono text-caption-2-regular text-text-tertiary">
              {t('exhibits.apiResponse')}
            </span>
          </div>
          <pre
            dir="ltr"
            className="overflow-x-auto p-4 text-start font-mono text-caption-2-regular text-text-secondary lg:text-body-2-regular"
          >
            <code>{`{
  "ok": true,
  "data": {
    "address": "k7fq2m9x@mail.example.com",
    "kind": "temp",
    "expiresAt": 1795012419000,
    "retained": false
  }
}`}</code>
          </pre>
        </div>
      </div>

      <p className="border-t border-separator-border bg-background-secondary-default px-4 py-2.5 text-caption-2-regular text-text-secondary">
        {t('exhibits.apiNote')}
      </p>
    </Frame>
  )
}
