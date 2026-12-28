import { useTranslation } from 'react-i18next'

import { Frame } from './shared'

/**
 * 落地页「Agent 邮箱」章节图版：与 ApiExhibit 同一套「灰底相框 + 白纸内页」语言，
 * 左请求右响应展示创建 agent 邮箱，底部三格流程说明接入闭环与作用域隔离。
 */
export function AgentExhibit() {
  const { t } = useTranslation('marketing')
  return (
    <Frame>
      <div className="grid lg:grid-cols-2">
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
            <code>{`curl -X POST $SITE/api/v1/mailboxes \\
  -H "Authorization: Bearer asms_••••" \\
  -H "Content-Type: application/json" \\
  -d '{"kind":"agent"}'`}</code>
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
    "address": "agent-x7k9p2q1m4@mail.example.com",
    "kind": "agent",
    "expiresAt": null
  }
}`}</code>
          </pre>
        </div>
      </div>

      <div className="grid border-t border-separator-border sm:grid-cols-3">
        <div className="border-b border-separator-border p-4 sm:border-e sm:border-b-0">
          <p className="text-body-medium text-text-primary">
            {t('exhibits.agentStep1Title')}
          </p>
          <p className="mt-1.5 text-caption-2-regular leading-relaxed text-text-secondary">
            {t('exhibits.agentStep1Note')}
          </p>
        </div>
        <div className="border-b border-separator-border p-4 sm:border-e sm:border-b-0">
          <p className="text-body-medium text-text-primary">
            {t('exhibits.agentStep2Title')}
          </p>
          <p className="mt-1.5 text-caption-2-regular leading-relaxed text-text-secondary">
            {t('exhibits.agentStep2Note')}
          </p>
        </div>
        <div className="p-4">
          <p className="text-body-medium text-text-primary">
            {t('exhibits.agentStep3Title')}
          </p>
          <p className="mt-1.5 text-caption-2-regular leading-relaxed text-text-secondary">
            {t('exhibits.agentStep3Note')}
          </p>
        </div>
      </div>

      <p className="border-t border-separator-border bg-background-secondary-default px-4 py-2.5 text-caption-2-regular text-text-secondary">
        {t('exhibits.agentNote')}
      </p>
    </Frame>
  )
}
