import type { ComponentType, ReactNode } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { ThemeToggle } from '#/components/application/theme/theme-toggle'
import { LocaleSwitcher } from '#/components/application/i18n/locale-switcher'
import { AppShell } from '#/components/shell/app-shell'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'
import {
  SidebarAccount,
  SidebarNav,
  SidebarNavLink,
} from '#/components/shell/sidebar'
import type { FileRoutesByTo } from '#/routeTree.gen'

type IconComponent = ComponentType<{
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
}>

export interface NavShellItem {
  to: keyof FileRoutesByTo
  label: string
  icon: IconComponent
  /** 仅在路径完全相等时高亮；用于 `/admin` 这类同时是父路由的入口 */
  exact?: boolean
}

/**
 * 带左侧导航的分区外壳：账户卡 + 导航列表 + 主题切换。
 *
 * 管理后台与个人设置共用一套骨架，避免两处侧栏各自漂移；差异只通过
 * `title` / `items` / `navFooter` / `headerActions` / `contentClassName` 表达。
 */
export function NavShell({
  navLabel,
  title,
  items,
  navFooter,
  headerActions,
  contentClassName,
  children,
}: {
  navLabel: string
  title: string
  items: readonly NavShellItem[]
  /** 导航列表末尾的分组入口（与上方条目之间自动加分隔线） */
  navFooter?: (closeNav: () => void) => ReactNode
  headerActions?: ReactNode
  contentClassName?: string
  children: ReactNode
}) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const fade = useScrollFade()
  const { t } = useTranslation()

  return (
    <AppShell
      navLabel={navLabel}
      header={
        <>
          <h1 className="min-w-0 flex-1 truncate text-title-3-semibold text-text-primary">
            {title}
          </h1>
          {headerActions}
        </>
      }
      contentClassName={contentClassName}
      sidebar={(closeNav) => (
        <div className="flex h-full min-h-0 flex-col gap-4">
          <SidebarAccount />
          <div className="relative min-h-0 flex-1">
            <div onScroll={fade.onScroll} className="h-full overflow-y-auto">
              <SidebarNav>
                {items.map((item) => (
                  <SidebarNavLink
                    key={item.to}
                    to={item.to}
                    icon={item.icon}
                    label={item.label}
                    active={
                      item.exact
                        ? pathname === item.to
                        : pathname.startsWith(item.to)
                    }
                    onClick={closeNav}
                  />
                ))}
                {navFooter ? (
                  <>
                    <div
                      className="my-2 border-t border-separator-border"
                      aria-hidden
                    />
                    {navFooter(closeNav)}
                  </>
                ) : null}
              </SidebarNav>
            </div>
            <ScrollFade
              progress={fade.progress}
              surfaceClassName="from-background-secondary-default"
            />
          </div>
          <div className="flex flex-col gap-2 border-t border-separator-border pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption-1-regular text-text-tertiary">
                {t('nav.theme')}
              </span>
              <ThemeToggle appearance="segmented" size="small" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption-1-regular text-text-tertiary">
                {t('nav.language')}
              </span>
              <LocaleSwitcher />
            </div>
          </div>
        </div>
      )}
    >
      {children}
    </AppShell>
  )
}
