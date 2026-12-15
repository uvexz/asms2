import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RiArrowRightLine,
  RiFileCopyLine,
  RiKey2Line,
  RiShieldCheckLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { PageSection } from '#/components/application/ui/page-section'
import { domainsQuery } from '#/lib/api'
import { CodeBlock } from '#/components/developer/code-block'

function StepRow({
  step,
  title,
  children,
}: {
  step: number
  title: string
  children: ReactNode
}) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-100 text-caption-1-semibold text-accent-700">
        {step}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-body-medium text-text-primary">{title}</p>
        <div className="mt-1 flex flex-col gap-2 text-caption-1-regular text-text-secondary">
          {children}
        </div>
      </div>
    </li>
  )
}

function ttlLabel(
  minutes: number,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (minutes % 60 === 0) {
    return t('developer:addy.ttlHours', { count: minutes / 60 })
  }
  return t('developer:addy.ttlMinutes', { count: minutes })
}

export function AddyIntegrationSection({
  baseUrl,
  tempTtlMinutes,
  allowDomainChoice,
}: {
  baseUrl: string
  tempTtlMinutes: number
  allowDomainChoice: boolean
}) {
  const { t } = useTranslation('developer')
  const domains = useQuery(domainsQuery('temp'))
  const allDomains = domains.data ?? []
  // 站点关闭域名选择时接口也只接受默认别名域,页面上不要展示会失败的其他域名。
  // 站点关闭域名选择时接口只接受 resolveDomain 选出的默认域(排序后的第一个)。
  const list = allowDomainChoice ? allDomains : allDomains.slice(0, 1)
  const recommended = list.find((item) => item.isDefaultTemp) ?? list.at(0)
  const endpoint = `${baseUrl || 'https://your-domain'}/api/v1/aliases`

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('addy.copied', { label }))
    } catch {
      toast.error(t('addy.copyFailed'))
    }
  }

  return (
    <PageSection title={t('addy.title')} description={t('addy.description')}>
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-accent-200 bg-accent-50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <RiShieldCheckLine className="size-4 text-accent-700" aria-hidden />
            <span className="text-body-medium text-accent-900">
              {t('addy.compatible')}
            </span>
            <code
              className="rounded bg-accent-100 px-1.5 py-0.5 font-mono text-caption-1-medium text-accent-800"
              dir="ltr"
            >
              POST /api/v1/aliases
            </code>
          </div>
          <p className="mt-1 text-caption-1-regular text-accent-800">
            {t('addy.noForwarding', {
              ttl: ttlLabel(tempTtlMinutes, t as never),
            })}
          </p>
        </div>

        <ol className="flex flex-col gap-4">
          <StepRow step={1} title={t('addy.step1Title')}>
            <p>{t('addy.step1Body')}</p>
          </StepRow>

          <StepRow step={2} title={t('addy.step2Title')}>
            <p>{t('addy.step2Body')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <code
                className="break-all rounded-md border border-border-button-default bg-background-secondary-default px-2 py-1 font-mono text-caption-1-medium text-text-primary"
                dir="ltr"
              >
                {baseUrl || 'https://your-domain'}
              </code>
              <Button
                size="xs"
                variant="secondary"
                leadingIcon={RiFileCopyLine}
                onClick={() =>
                  void copy(
                    baseUrl || 'https://your-domain',
                    t('addy.copyServiceUrl'),
                  )
                }
              >
                {t('addy.copy')}
              </Button>
            </div>
          </StepRow>

          <StepRow step={3} title={t('addy.step3Title')}>
            <p>{t('addy.step3Body')}</p>
            <div className="flex items-center gap-2 text-text-tertiary">
              <RiKey2Line className="size-4" aria-hidden />
              <span>{t('addy.bearerHint')}</span>
            </div>
          </StepRow>

          <StepRow step={4} title={t('addy.step4Title')}>
            <p>{t('addy.step4Body')}</p>
            {allowDomainChoice ? null : <p>{t('addy.domainChoiceOff')}</p>}
            {domains.isLoading ? (
              <div className="flex items-center gap-2 text-text-tertiary">
                <Spinner className="size-4" /> {t('addy.loadingDomains')}
              </div>
            ) : null}
            {domains.isError ? (
              <ErrorState
                compact
                error={domains.error}
                onRetry={() => void domains.refetch()}
                className="py-2"
              />
            ) : null}
            {!domains.isLoading && !domains.isError && list.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border-button-default px-3 py-2 text-text-tertiary">
                {t('addy.noDomains')}
              </p>
            ) : null}
            {list.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {list.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      void copy(item.hostname, t('addy.copyDomain'))
                    }
                    className="group inline-flex items-center gap-1.5 rounded-full border border-border-button-default bg-background-secondary-default px-2.5 py-1 transition-colors hover:bg-background-secondary-hover"
                  >
                    <span
                      className="font-mono text-caption-1-medium text-text-primary"
                      dir="ltr"
                    >
                      {item.hostname}
                    </span>
                    {recommended?.id === item.id ? (
                      <Chip color="lime" variant="caption">
                        {t('addy.recommended')}
                      </Chip>
                    ) : null}
                    <RiFileCopyLine
                      className="size-3.5 text-foreground-icon-tertiary group-hover:text-foreground-icon-primary"
                      aria-hidden
                    />
                  </button>
                ))}
              </div>
            ) : null}
            {recommended ? (
              <div className="flex flex-wrap items-center gap-2">
                <span>{t('addy.recommendedFill')}</span>
                <code
                  className="rounded bg-background-tertiary-default px-1.5 py-0.5 font-mono text-caption-1-medium text-text-primary"
                  dir="ltr"
                >
                  {recommended.hostname}
                </code>
                <RiArrowRightLine
                  className="size-3.5 text-foreground-icon-tertiary"
                  aria-hidden
                />
                <span>
                  {t('addy.example', { domain: recommended.hostname })}
                </span>
              </div>
            ) : null}
          </StepRow>
        </ol>

        <div className="flex flex-col gap-3">
          <p className="text-caption-1-semibold text-text-secondary">
            {t('addy.endpointExample')}
          </p>
          <CodeBlock
            label="http"
            code={`POST ${endpoint}
Authorization: Bearer $ASMS_API_KEY
Content-Type: application/json

{
  "domain": "${recommended?.hostname ?? 'mail.example.com'}",
  "description": "Bitwarden (github.com)"
}`}
          />
          <CodeBlock
            label="201 Created"
            code={`{
  "data": {
    "id": "mb_xxx",
    "email": "liuxiang1998@${recommended?.hostname ?? 'mail.example.com'}",
    "description": "Bitwarden (github.com)",
    "domain": "${recommended?.hostname ?? 'mail.example.com'}",
    "active": true,
    "created_at": "...",
    "expires_at": "...",
    "retained": false
  }
}`}
          />
        </div>
      </div>
    </PageSection>
  )
}
