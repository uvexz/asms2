import { useEffect, useState } from 'react'
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import {
  RiBookOpenLine,
  RiKey2Line,
  RiLinksLine,
  RiRobot2Line,
} from '@remixicon/react'

import { ApiKeyPanel } from '#/components/developer/api-key-panel'
import { AgentAccessPanel } from '#/components/developer/agent-access-panel'
import { AddyIntegrationSection } from '#/components/developer/addy-integration'
import { ApiDocsSection } from '#/components/developer/api-docs'
import { cx } from '#/utils/cx'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/settings/api')({
  head: pageHead('settings:api.pageTitle'),
  component: ApiPage,
})

const rootApi = getRouteApi('__root__')

const SECTIONS = [
  { id: 'api-keys', labelKey: 'api.apiKeys', icon: RiKey2Line },
  { id: 'agent', labelKey: 'api.agent', icon: RiRobot2Line },
  { id: 'bitwarden', labelKey: 'api.bitwarden', icon: RiLinksLine },
  { id: 'docs', labelKey: 'api.docs', icon: RiBookOpenLine },
] as const

function ApiPage() {
  const { t } = useTranslation('settings')
  const { site } = rootApi.useLoaderData()
  // 服务端渲染时没有 window;先留空,水合后取真实 origin,避免把 localhost 写死
  const [baseUrl, setBaseUrl] = useState('')

  useEffect(() => {
    setBaseUrl(window.location.origin)
  }, [])

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">
          {t('api.heading')}
        </h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          {t('api.description')}
        </p>
      </div>

      <nav
        aria-label={t('api.navLabel')}
        className="flex flex-wrap items-center gap-1 rounded-2xl border border-border-button-default bg-background-secondary-default p-1"
      >
        {SECTIONS.map(({ id, labelKey, icon: Icon }) => (
          <a
            key={id}
            href={`#${id}`}
            className={cx(
              'inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-caption-1-medium text-text-secondary transition-colors',
              'hover:bg-background-secondary-hover hover:text-text-primary',
              'outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
            )}
          >
            <Icon className="size-4" aria-hidden />
            {t(labelKey)}
          </a>
        ))}
      </nav>

      <div id="api-keys" className="scroll-mt-6">
        <ApiKeyPanel />
      </div>

      <div id="agent" className="scroll-mt-6">
        <AgentAccessPanel baseUrl={baseUrl} />
      </div>

      <div id="bitwarden" className="scroll-mt-6">
        <AddyIntegrationSection
          baseUrl={baseUrl}
          tempTtlMinutes={site.tempTtlMinutes}
          allowDomainChoice={site.allowUserDomainChoice}
        />
      </div>

      <div id="docs" className="scroll-mt-6">
        <ApiDocsSection baseUrl={baseUrl} />
      </div>
    </div>
  )
}
