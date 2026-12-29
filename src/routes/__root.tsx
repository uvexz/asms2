import {
  HeadContent,
  Scripts,
  createRootRouteWithContext,
  getRouteApi,
  useRouter,
} from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { TanStackDevtools } from '@tanstack/react-devtools'
import { I18nextProvider } from 'react-i18next'

import { DirectionProvider } from '#/components/foundations/direction/direction'
import { Toaster } from '#/components/base/toast/toast'
import { RouteErrorState } from '#/components/application/errors/error-state'
import { SiteAnnouncement } from '#/components/application/ui/site-announcement'
import { THEME_INIT_SCRIPT } from '#/components/application/theme/theme-init'
import { localeQuery, publicSiteQuery, sessionQuery } from '#/lib/api'
import { DEFAULT_LOCALE } from '#/i18n/config'
import { getI18n, translateForLocale } from '#/i18n'

import TanStackQueryDevtools from '../integrations/tanstack-query/devtools'

import appCss from '../styles.css?url'

import type { QueryClient } from '@tanstack/react-query'

interface MyRouterContext {
  queryClient: QueryClient
}

const rootApi = getRouteApi('__root__')

/** /public 下的默认图标套装；站点配置了 faviconUrl 时会被覆盖 */
const DEFAULT_ICON_LINKS = [
  { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
  {
    rel: 'icon',
    type: 'image/png',
    sizes: '32x32',
    href: '/favicon-32x32.png',
  },
  {
    rel: 'icon',
    type: 'image/png',
    sizes: '16x16',
    href: '/favicon-16x16.png',
  },
]

export const Route = createRootRouteWithContext<MyRouterContext>()({
  beforeLoad: async ({ context }) => {
    // 每次导航都会跑 beforeLoad（含 Link 预取）；走 query 缓存后 30s 内不再发 RPC
    const [session, locale] = await Promise.all([
      context.queryClient.query(sessionQuery),
      context.queryClient.query(localeQuery),
    ])
    return { session, locale }
  },
  loader: async ({ context }) => {
    // 站点信息走 query 缓存（30s），避免登录/退出等 router.invalidate() 后重复请求
    const [site, locale] = await Promise.all([
      context.queryClient.query(publicSiteQuery),
      context.queryClient.query(localeQuery),
    ])
    return { site, locale }
  },
  head: ({ loaderData }) => {
    const faviconUrl = loaderData?.site.faviconUrl
    const locale = loaderData?.locale ?? DEFAULT_LOCALE
    return {
      meta: [
        { charSet: 'utf-8' },
        {
          name: 'viewport',
          content: 'width=device-width, initial-scale=1',
        },
        {
          title: loaderData ? loaderData.site.siteName : 'asms2',
        },
        {
          name: 'description',
          content: loaderData
            ? loaderData.site.siteDescription
            : translateForLocale(locale, 'common:meta.description'),
        },
      ],
      links: [
        { rel: 'stylesheet', href: appCss },
        ...(faviconUrl
          ? [{ rel: 'icon', href: faviconUrl }]
          : DEFAULT_ICON_LINKS),
        {
          rel: 'apple-touch-icon',
          sizes: '180x180',
          href: '/apple-touch-icon.png',
        },
        { rel: 'manifest', href: '/site.webmanifest' },
      ],
    }
  },
  errorComponent: RouteErrorState,
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  // 生产环境有 nonce 版 CSP，内联脚本必须带上本次请求的 nonce 才会执行
  const nonce = useRouter().options.ssr?.nonce
  const { locale, site } = rootApi.useLoaderData()
  const i18n = getI18n(locale)
  return (
    <html lang={locale}>
      <head>
        {/* 阻塞式初始化：hydration 前确定明暗，避免暗色用户看到白屏闪烁 */}
        <script
          nonce={nonce}
          // 浏览器会把 nonce 属性读成空串（防侧信道），hydration 比对必然不一致
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
        <HeadContent />
      </head>
      <body className="bg-background-full text-text-primary antialiased">
        <I18nextProvider i18n={i18n}>
          <DirectionProvider locale={locale}>
            {children}
            <SiteAnnouncement markdown={site.announcementMarkdown} />
            <Toaster position="bottom-end" />
          </DirectionProvider>
        </I18nextProvider>
        {import.meta.env.DEV ? (
          <TanStackDevtools
            config={{ position: 'bottom-right' }}
            plugins={[
              {
                name: 'Tanstack Router',
                render: <TanStackRouterDevtoolsPanel />,
              },
              TanStackQueryDevtools,
            ]}
          />
        ) : null}
        <Scripts />
      </body>
    </html>
  )
}
