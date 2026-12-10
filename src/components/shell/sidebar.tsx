import type { ComponentType, ReactNode } from 'react'
import {
  Link,
  getRouteApi,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import {
  RiArrowDownSLine,
  RiFileTextLine,
  RiKey2Line,
  RiLogoutBoxRLine,
  RiMailLine,
  RiSettings4Line,
  RiShieldCheckLine,
  RiShieldKeyholeLine,
} from '@remixicon/react'

import { Chip } from '#/components/base/badges/chip'
import {
  Dropdown,
  DropdownDivider,
  DropdownItem,
  DropdownPopover,
  DropdownTrigger,
} from '#/components/base/dropdown/dropdown'
import { UserAvatar } from '#/components/shell/user-avatar'
import { cx } from '#/utils/cx'
import { performSignOut } from '#/lib/sign-out'
import type { FileRoutesByTo } from '#/routeTree.gen'

const rootApi = getRouteApi('__root__')

type IconComponent = ComponentType<{
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
}>

export function SidebarNav({ children }: { children: ReactNode }) {
  return <nav className="flex flex-col gap-0.5">{children}</nav>
}

function itemClass(active: boolean) {
  return cx(
    'flex items-center gap-2 rounded-lg px-2.5 py-2 text-body-medium transition-colors outline-none',
    'focus-visible:ring-2 focus-visible:ring-border-focus-ring',
    active
      ? 'bg-accent-50 text-accent-700'
      : 'text-text-secondary hover:bg-background-secondary-hover',
  )
}

interface SidebarNavItemProps {
  icon: IconComponent
  label: string
  active: boolean
  trailing?: ReactNode
}

export function SidebarNavButton({
  icon: Icon,
  label,
  active,
  trailing,
  onClick,
}: SidebarNavItemProps & { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cx('w-full text-start', itemClass(active))}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="flex-1 truncate">{label}</span>
      {trailing}
    </button>
  )
}

export function SidebarNavLink({
  to,
  icon: Icon,
  label,
  active,
  trailing,
  onClick,
}: SidebarNavItemProps & { to: keyof FileRoutesByTo; onClick?: () => void }) {
  return (
    <Link
      to={to}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={itemClass(active)}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="flex-1 truncate">{label}</span>
      {trailing}
    </Link>
  )
}

export function SidebarAccount() {
  const { session } = rootApi.useRouteContext()
  const navigate = useNavigate()
  const router = useRouter()
  const queryClient = useQueryClient()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const inAdmin = pathname.startsWith('/admin')

  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <UserAvatar
          name={session?.name}
          email={session?.email}
          image={session?.image}
          size="sm"
        />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <p className="truncate text-body-medium text-text-primary">
              {session?.name ?? '未登录'}
            </p>
            {session?.levelName ? (
              // 等级标签：caption 尺寸 + py-0 让它在昵称行内不撑高行距；
              // 昵称过长时由昵称截断，标签始终完整可读
              <Chip
                variant="caption"
                color="purple"
                className="shrink-0 py-0"
                title={`用户等级：${session.levelName}`}
              >
                {session.levelName}
              </Chip>
            ) : null}
          </div>
          <p className="truncate text-caption-1-regular text-text-tertiary">
            {session?.email}
          </p>
        </div>
      </div>
      <Dropdown>
        <DropdownTrigger
          aria-label="账户菜单"
          className="rounded-lg p-1.5 text-foreground-icon-secondary hover:bg-background-secondary-hover"
        >
          <RiArrowDownSLine className="size-4" aria-hidden />
        </DropdownTrigger>
        <DropdownPopover aria-label="账户菜单" placement="bottom end">
          <DropdownItem
            onSelect={() => {
              void navigate({ to: '/settings/profile' })
            }}
          >
            <RiSettings4Line className="size-4" aria-hidden /> 个人设置
          </DropdownItem>
          <DropdownItem
            onSelect={() => {
              void navigate({ to: '/settings/api' })
            }}
          >
            <RiKey2Line className="size-4" aria-hidden /> API 访问
          </DropdownItem>
          {session?.role === 'admin' ? (
            inAdmin ? (
              <DropdownItem
                onSelect={() => {
                  void navigate({ to: '/mail', search: { folder: 'inbox' } })
                }}
              >
                <RiMailLine className="size-4" aria-hidden /> 返回邮箱
              </DropdownItem>
            ) : (
              <DropdownItem
                onSelect={() => {
                  void navigate({ to: '/admin' })
                }}
              >
                <RiShieldKeyholeLine className="size-4" aria-hidden /> 管理后台
              </DropdownItem>
            )
          ) : null}
          <DropdownDivider />
          <DropdownItem
            onSelect={() => {
              void navigate({ to: '/terms' })
            }}
          >
            <RiFileTextLine className="size-4" aria-hidden /> 服务条款
          </DropdownItem>
          <DropdownItem
            onSelect={() => {
              void navigate({ to: '/privacy' })
            }}
          >
            <RiShieldCheckLine className="size-4" aria-hidden /> 隐私政策
          </DropdownItem>
          <DropdownDivider />
          <DropdownItem
            onSelect={() => {
              void performSignOut({ queryClient, router, navigate })
            }}
          >
            <RiLogoutBoxRLine className="size-4" aria-hidden /> 退出登录
          </DropdownItem>
        </DropdownPopover>
      </Dropdown>
    </div>
  )
}
