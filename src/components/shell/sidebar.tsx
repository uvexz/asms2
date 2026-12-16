import type { ComponentType, ReactNode } from 'react'
import {
  Link,
  getRouteApi,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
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
import { LocaleSwitcher } from '#/components/application/i18n/locale-switcher'
import { ThemeToggle } from '#/components/application/theme/theme-toggle'
import {
  Dropdown,
  DropdownDivider,
  DropdownItem,
  DropdownPopover,
  DropdownTrigger,
} from '#/components/base/dropdown/dropdown'
import { Tooltip, TooltipTrigger } from '#/components/base/tooltip/tooltip'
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
  const { t } = useTranslation()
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
              {session?.name ?? t('nav.notSignedIn')}
            </p>
            {session?.levelName ? (
              // 等级标签：caption 尺寸 + py-0 让它在昵称行内不撑高行距；
              // 昵称过长时由昵称截断，标签始终完整可读
              <Link
                to="/settings/level"
                className="shrink-0 rounded-md outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                title={t('nav.levelTooltip', { level: session.levelName })}
                aria-label={t('nav.levelTooltip', { level: session.levelName })}
              >
                <Chip variant="caption" color="purple" className="py-0">
                  {session.levelName}
                </Chip>
              </Link>
            ) : null}
          </div>
          <p className="truncate text-caption-1-regular text-text-tertiary">
            {session?.email}
          </p>
        </div>
      </div>
      <Dropdown>
        <TooltipTrigger delay={300}>
          <DropdownTrigger
            aria-label={t('nav.accountMenu')}
            className="rounded-lg p-1.5 text-foreground-icon-secondary hover:bg-background-secondary-hover"
          >
            <RiArrowDownSLine className="size-4" aria-hidden />
          </DropdownTrigger>
          <Tooltip>{t('nav.accountMenu')}</Tooltip>
        </TooltipTrigger>
        <DropdownPopover
          aria-label={t('nav.accountMenu')}
          placement="bottom end"
        >
          <DropdownItem
            onSelect={() => {
              void navigate({ to: '/settings/profile' })
            }}
          >
            <RiSettings4Line className="size-4" aria-hidden />{' '}
            {t('nav.settings')}
          </DropdownItem>
          <DropdownItem
            onSelect={() => {
              void navigate({ to: '/settings/api' })
            }}
          >
            <RiKey2Line className="size-4" aria-hidden /> {t('nav.api')}
          </DropdownItem>
          {session?.role === 'admin' ? (
            inAdmin ? (
              <DropdownItem
                onSelect={() => {
                  void navigate({ to: '/mail', search: { folder: 'inbox' } })
                }}
              >
                <RiMailLine className="size-4" aria-hidden />{' '}
                {t('nav.backToMail')}
              </DropdownItem>
            ) : (
              <DropdownItem
                onSelect={() => {
                  void navigate({ to: '/admin' })
                }}
              >
                <RiShieldKeyholeLine className="size-4" aria-hidden />{' '}
                {t('nav.admin')}
              </DropdownItem>
            )
          ) : null}
          <DropdownDivider />
          <DropdownItem
            onSelect={() => {
              void navigate({ to: '/terms' })
            }}
          >
            <RiFileTextLine className="size-4" aria-hidden /> {t('nav.terms')}
          </DropdownItem>
          <DropdownItem
            onSelect={() => {
              void navigate({ to: '/privacy' })
            }}
          >
            <RiShieldCheckLine className="size-4" aria-hidden />{' '}
            {t('nav.privacy')}
          </DropdownItem>
          <DropdownDivider />
          <DropdownItem
            onSelect={() => {
              void performSignOut({ queryClient, router, navigate })
            }}
          >
            <RiLogoutBoxRLine className="size-4" aria-hidden />{' '}
            {t('nav.signOut')}
          </DropdownItem>
        </DropdownPopover>
      </Dropdown>
    </div>
  )
}

/**
 * 侧栏底部的外观偏好（主题 + 语言）。导航外壳与邮箱首页共用，
 * 保证两处侧栏底部的控件与排版一致。
 */
export function SidebarPreferences() {
  const { t } = useTranslation()

  return (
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
  )
}
