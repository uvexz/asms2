import {
  Outlet,
  createFileRoute,
  redirect,
  useNavigate,
} from '@tanstack/react-router'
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

const NAV: NavShellItem[] = [
  { to: '/settings/profile', label: '个人资料', icon: RiUser3Line },
  { to: '/settings/level', label: '用户等级', icon: RiVipCrownLine },
  { to: '/settings/security', label: '密码与安全', icon: RiShieldKeyholeLine },
  { to: '/settings/mailbox', label: '邮箱管理', icon: RiMailSettingsLine },
  { to: '/settings/rules', label: '收件规则', icon: RiForbidLine },
  { to: '/settings/spam', label: '反垃圾', icon: RiSpam2Line },
  { to: '/settings/api', label: 'API 访问', icon: RiKey2Line },
]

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
  head: pageHead('个人设置'),
  component: SettingsLayout,
})

function SettingsLayout() {
  const navigate = useNavigate()

  return (
    <NavShell
      navLabel="设置导航"
      title="个人设置"
      items={NAV}
      contentClassName="mx-auto w-full max-w-4xl"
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
      navFooter={(closeNav) => (
        <SidebarNavButton
          icon={RiMailLine}
          label="返回邮箱"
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
