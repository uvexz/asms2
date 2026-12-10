import type { ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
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

const NAV: NavShellItem[] = [
  { to: '/admin', label: '管理概览', icon: RiShieldKeyholeLine, exact: true },
  { to: '/admin/site', label: '站点信息', icon: RiSettings4Line },
  { to: '/admin/domains', label: '域名管理', icon: RiGlobalLine },
  { to: '/admin/providers', label: '发信服务', icon: RiKey2Line },
  { to: '/admin/auth', label: '登录设置', icon: RiLockPasswordLine },
  { to: '/admin/telegram', label: 'Telegram', icon: RiTelegram2Line },
  { to: '/admin/users', label: '用户管理', icon: RiTeamLine },
  { to: '/admin/levels', label: '用户等级', icon: RiVipCrownLine },
  { to: '/admin/upgrade-codes', label: '升级码', icon: RiCoupon3Line },
  { to: '/admin/mailboxes', label: '邮箱管理', icon: RiInboxLine },
  { to: '/admin/storage', label: '附件存储', icon: RiHardDrive2Line },
  { to: '/admin/logs', label: '系统日志', icon: RiTerminalBoxLine },
]

export function AdminShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate()

  return (
    <NavShell
      navLabel="管理导航"
      title="管理后台"
      items={NAV}
      headerActions={
        <IconButton
          className="lg:hidden"
          size="small"
          icon={RiMailLine}
          aria-label="返回邮箱"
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
