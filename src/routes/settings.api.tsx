import { useEffect, useState } from 'react'
import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { RiBookOpenLine, RiKey2Line, RiLinksLine } from '@remixicon/react'

import { ApiKeyPanel } from '#/components/developer/api-key-panel'
import { AddyIntegrationSection } from '#/components/developer/addy-integration'
import { ApiDocsSection } from '#/components/developer/api-docs'
import { cx } from '#/utils/cx'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/settings/api')({
  head: pageHead('API 访问 · 个人设置'),
  component: ApiPage,
})

const rootApi = getRouteApi('__root__')

const SECTIONS = [
  { id: 'api-keys', label: 'API Key', icon: RiKey2Line },
  { id: 'bitwarden', label: 'Bitwarden 集成', icon: RiLinksLine },
  { id: 'docs', label: 'API 文档', icon: RiBookOpenLine },
] as const

function ApiPage() {
  const { site } = rootApi.useLoaderData()
  // 服务端渲染时没有 window;先留空,水合后取真实 origin,避免把 localhost 写死
  const [baseUrl, setBaseUrl] = useState('')

  useEffect(() => {
    setBaseUrl(window.location.origin)
  }, [])

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">API 访问</h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          管理 API Key、查看接口文档,并在 Bitwarden 中使用 addy.io
          兼容接口创建临时邮箱
        </p>
      </div>

      <nav
        aria-label="本页导航"
        className="flex flex-wrap items-center gap-1 rounded-2xl border border-border-button-default bg-background-secondary-default p-1"
      >
        {SECTIONS.map(({ id, label, icon: Icon }) => (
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
            {label}
          </a>
        ))}
      </nav>

      <div id="api-keys" className="scroll-mt-6">
        <ApiKeyPanel />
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
