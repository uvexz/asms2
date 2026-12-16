import { useState } from 'react'
import type { ReactNode } from 'react'
import { RiMenuLine } from '@remixicon/react'
import { useTranslation } from 'react-i18next'

import { IconButton } from '#/components/base/buttons/icon-button'
import { Drawer, DrawerBody } from '#/components/base/drawer/drawer'
import { CommandPalette } from '#/components/command-palette/command-palette'
import { cx } from '#/utils/cx'

export function AppShell({
  navLabel,
  header,
  sidebar,
  children,
  fixed = false,
  contentClassName,
}: {
  navLabel: string
  header: ReactNode
  sidebar: (closeNav: () => void) => ReactNode
  children: ReactNode
  fixed?: boolean
  contentClassName?: string
}) {
  const { t } = useTranslation()
  const [navOpen, setNavOpen] = useState(false)
  const closeNav = () => setNavOpen(false)

  return (
    <div
      className={cx(
        'flex bg-background-full',
        fixed ? 'h-dvh overflow-hidden' : 'min-h-dvh',
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background-primary-default focus:px-3 focus:py-2 focus:text-body-medium focus:text-text-primary"
      >
        {t('nav.skipToContent')}
      </a>
      {/* 非 fixed 布局下页面整体滚动，侧栏需粘住视口并占满一屏：
          否则底部主题/语言控件会被长页面带到文档末尾。 */}
      <aside className="sticky top-0 hidden h-dvh w-[272px] shrink-0 flex-col border-e border-separator-border bg-background-secondary-default p-3 lg:flex">
        {sidebar(closeNav)}
      </aside>

      <Drawer
        placement="start"
        size="sm"
        isOpen={navOpen}
        onOpenChange={setNavOpen}
        aria-label={navLabel}
        // Drop Modal's 24px vertical padding so the rail fills the panel.
        className="py-0"
      >
        <DrawerBody className="w-full p-3">{sidebar(closeNav)}</DrawerBody>
      </Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-separator-border px-3 lg:px-5">
          <IconButton
            className="lg:hidden"
            size="small"
            icon={RiMenuLine}
            aria-label={t('nav.openNav', { label: navLabel })}
            onClick={() => setNavOpen(true)}
          />
          {header}
          <CommandPalette />
        </header>
        {fixed ? (
          <main id="main-content" className="flex min-h-0 flex-1">
            {children}
          </main>
        ) : (
          <main
            id="main-content"
            className={cx('p-4 md:p-6', contentClassName)}
          >
            {children}
          </main>
        )}
      </div>
    </div>
  )
}
