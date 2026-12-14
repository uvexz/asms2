import {
  Outlet,
  createFileRoute,
  redirect,
  useNavigate,
} from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import {
  RiForbidLine,
  RiKey2Line,
  RiMailLine,
  RiMailSettingsLine,
  RiShieldKeyholeLine,
  RiSpam2Line,
  RiUser3Line,
  RiVipCrownLine,
} from '@remixicon/react'

import { IconButton } from '#/components/base/buttons/icon-button'
import { NavShell } from '#/components/shell/nav-shell'
import type { NavShellItem } from '#/components/shell/nav-shell'
import { SidebarNavButton } from '#/components/shell/sidebar'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/settings')({
  beforeLoad: ({ context }) => {
    if (!context.session) {
      throw redirect({ to: '/login' })
    }
    if (
      context.session.emailVerificationRequired &&
      !context.session.emailVerified
    ) {
      throw redirect({ to: '/verify-email' })
    }
  },
  head: pageHead('settings:nav.title'),
  component: SettingsLayout,
})

function SettingsLayout() {
  const navigate = useNavigate()
  const { t } = useTranslation('settings')

  const nav: NavShellItem[] = [
    { to: '/settings/profile', label: t('nav.profile'), icon: RiUser3Line },
    { to: '/settings/level', label: t('nav.level'), icon: RiVipCrownLine },
    {
      to: '/settings/security',
      label: t('nav.security'),
      icon: RiShieldKeyholeLine,
    },
    {
      to: '/settings/mailbox',
      label: t('nav.mailbox'),
      icon: RiMailSettingsLine,
    },
    { to: '/settings/rules', label: t('nav.rules'), icon: RiForbidLine },
    { to: '/settings/spam', label: t('nav.spam'), icon: RiSpam2Line },
    { to: '/settings/api', label: t('nav.api'), icon: RiKey2Line },
  ]

  return (
    <NavShell
      navLabel={t('nav.label')}
      title={t('nav.title')}
      items={nav}
      contentClassName="mx-auto w-full max-w-4xl"
      headerActions={
        <IconButton
          className="lg:hidden"
          size="small"
          icon={RiMailLine}
          aria-label={t('nav.backToMail')}
          onClick={() =>
            void navigate({ to: '/mail', search: { folder: 'inbox' } })
          }
        />
      }
      navFooter={(closeNav) => (
        <SidebarNavButton
          icon={RiMailLine}
          label={t('nav.backToMail')}
          active={false}
          onClick={() => {
            closeNav()
            void navigate({ to: '/mail', search: { folder: 'inbox' } })
          }}
        />
      )}
    >
      <Outlet />
    </NavShell>
  )
}
