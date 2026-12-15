import type { ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import {
  RiGlobalLine,
  RiInboxLine,
  RiHardDrive2Line,
  RiKey2Line,
  RiLockPasswordLine,
  RiMailLine,
  RiSettings4Line,
  RiShieldKeyholeLine,
  RiTeamLine,
  RiTelegram2Line,
  RiTerminalBoxLine,
  RiVipCrownLine,
  RiCoupon3Line,
} from '@remixicon/react'

import { IconButton } from '#/components/base/buttons/icon-button'
import { NavShell } from '#/components/shell/nav-shell'
import type { NavShellItem } from '#/components/shell/nav-shell'
import type { TranslationKey } from '#/i18n/types'

const NAV: {
  to: string
  labelKey: TranslationKey<'admin'>
  icon: typeof RiMailLine
  exact?: boolean
}[] = [
  { to: '/admin', labelKey: 'nav.overview', icon: RiShieldKeyholeLine, exact: true },
  { to: '/admin/site', labelKey: 'nav.site', icon: RiSettings4Line },
  { to: '/admin/domains', labelKey: 'nav.domains', icon: RiGlobalLine },
  { to: '/admin/providers', labelKey: 'nav.providers', icon: RiKey2Line },
  { to: '/admin/auth', labelKey: 'nav.auth', icon: RiLockPasswordLine },
  { to: '/admin/telegram', labelKey: 'nav.telegram', icon: RiTelegram2Line },
  { to: '/admin/users', labelKey: 'nav.users', icon: RiTeamLine },
  { to: '/admin/levels', labelKey: 'nav.levels', icon: RiVipCrownLine },
  { to: '/admin/upgrade-codes', labelKey: 'nav.upgradeCodes', icon: RiCoupon3Line },
  { to: '/admin/mailboxes', labelKey: 'nav.mailboxes', icon: RiInboxLine },
  { to: '/admin/storage', labelKey: 'nav.storage', icon: RiHardDrive2Line },
  { to: '/admin/logs', labelKey: 'nav.logs', icon: RiTerminalBoxLine },
]

export function AdminShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const { t } = useTranslation('admin')
  const items: NavShellItem[] = NAV.map((item) => ({
    to: item.to as NavShellItem['to'],
    label: t(item.labelKey),
    icon: item.icon,
    exact: item.exact,
  }))

  return (
    <NavShell
      navLabel={t('nav.label')}
      title={t('nav.title')}
      items={items}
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
    >
      {children}
    </NavShell>
  )
}
