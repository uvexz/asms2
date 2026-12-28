import { useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import {
  getRouteApi,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RiAddLine,
  RiArchiveLine,
  RiCommandLine,
  RiDeleteBinLine,
  RiForbidLine,
  RiInboxLine,
  RiKey2Line,
  RiMailLine,
  RiMailSendLine,
  RiMailUnreadLine,
  RiMoonLine,
  RiSearchLine,
  RiSettings3Line,
  RiSpam2Line,
  RiStarLine,
  RiSunLine,
} from '@remixicon/react'

import { IconButton } from '#/components/base/buttons/icon-button'
import { Input } from '#/components/base/input/input'
import { Modal, ModalBody } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'
import {
  applyTheme,
  useThemeMode,
} from '#/components/application/theme/theme-toggle'
import { mailboxesInfiniteQuery } from '#/lib/api'
import {
  requestMailIntent,
  OPEN_COMPOSE_EVENT,
  CREATE_MAILBOX_EVENT,
} from '#/lib/ui-events'
import { cx } from '#/utils/cx'
import type { TranslationKey } from '#/i18n/types'

const rootApi = getRouteApi('__root__')

type IconComponent = ComponentType<{
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
}>

interface Command {
  id: string
  label: string
  hint?: string
  group: string
  icon: IconComponent
  keywords?: string
  run: () => void
}

type FolderKey =
  'inbox' | 'starred' | 'unread' | 'sent' | 'archive' | 'spam' | 'trash'

const FOLDER_COMMANDS: {
  labelKey: TranslationKey<'common'>
  folder: FolderKey
  icon: IconComponent
}[] = [
  {
    labelKey: 'commandPalette.folders.inbox',
    folder: 'inbox',
    icon: RiInboxLine,
  },
  {
    labelKey: 'commandPalette.folders.starred',
    folder: 'starred',
    icon: RiStarLine,
  },
  {
    labelKey: 'commandPalette.folders.unread',
    folder: 'unread',
    icon: RiMailUnreadLine,
  },
  {
    labelKey: 'commandPalette.folders.sent',
    folder: 'sent',
    icon: RiMailSendLine,
  },
  {
    labelKey: 'commandPalette.folders.archive',
    folder: 'archive',
    icon: RiArchiveLine,
  },
  {
    labelKey: 'commandPalette.folders.spam',
    folder: 'spam',
    icon: RiSpam2Line,
  },
  {
    labelKey: 'commandPalette.folders.trash',
    folder: 'trash',
    icon: RiDeleteBinLine,
  },
]

export function CommandPalette() {
  const fade = useScrollFade()
  const navigate = useNavigate()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const { session } = rootApi.useRouteContext()
  const theme = useThemeMode()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const mailboxes = useInfiniteQuery({
    ...mailboxesInfiniteQuery(),
    enabled: open,
  })
  const mailboxItems = useMemo(() => {
    const seen = new Set<string>()
    const result: {
      id: string
      address: string
      kind: 'permanent' | 'temp' | 'agent'
    }[] = []
    for (const page of mailboxes.data?.pages ?? []) {
      for (const item of page) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        result.push({
          id: item.id,
          address: item.address,
          kind: item.kind,
        })
      }
    }
    return result
  }, [mailboxes.data])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        // 弹窗内（例如写信的 Markdown 编辑器用同一个快捷键插入链接）不抢焦点；
        // 命令面板自己打开时仍允许再按一次关闭。
        const target = event.target as HTMLElement | null
        const inDialog = Boolean(target?.closest('[role="dialog"]'))
        if (!open && inDialog) return
        if (
          !open &&
          target?.closest('input, textarea, [contenteditable="true"]')
        ) {
          return
        }
        event.preventDefault()
        setOpen((current) => !current)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActive(0)
    const timer = setTimeout(() => inputRef.current?.focus(), 30)
    return () => clearTimeout(timer)
  }, [open])

  // Input 组件不直接暴露 combobox 属性，这里补上 listbox 关联
  useEffect(() => {
    const input = inputRef.current
    if (!input || !open) return
    input.setAttribute('role', 'combobox')
    input.setAttribute('aria-expanded', 'true')
    input.setAttribute('aria-controls', 'command-palette-list')
  }, [open])

  const commands = useMemo<Command[]>(() => {
    const result: Command[] = []
    const go = (to: string, search?: Record<string, string>) =>
      navigate({ to, search } as never)

    result.push({
      id: 'compose',
      label: t('commandPalette.actions.compose'),
      hint: t('commandPalette.actions.composeHint'),
      group: t('commandPalette.groups.actions'),
      icon: RiMailLine,
      keywords: 'compose new mail 新邮件',
      run: () => {
        if (pathname.startsWith('/mail')) {
          window.dispatchEvent(new CustomEvent(OPEN_COMPOSE_EVENT))
        } else {
          requestMailIntent('compose')
          go('/mail')
        }
      },
    })
    result.push({
      id: 'create-mailbox',
      label: t('commandPalette.actions.createMailbox'),
      hint: t('commandPalette.actions.createMailboxHint'),
      group: t('commandPalette.groups.actions'),
      icon: RiAddLine,
      keywords: 'create mailbox alias 别名',
      run: () => {
        if (pathname.startsWith('/mail')) {
          window.dispatchEvent(new CustomEvent(CREATE_MAILBOX_EVENT))
        } else {
          requestMailIntent('create-mailbox')
          go('/mail')
        }
      },
    })
    result.push({
      id: 'theme',
      label:
        theme === 'dark'
          ? t('commandPalette.actions.switchToLight')
          : t('commandPalette.actions.switchToDark'),
      group: t('commandPalette.groups.actions'),
      icon: theme === 'dark' ? RiSunLine : RiMoonLine,
      keywords: 'theme dark light 主题 深色 浅色',
      run: () => applyTheme(theme === 'dark' ? 'light' : 'dark'),
    })

    for (const item of FOLDER_COMMANDS) {
      result.push({
        id: `folder-${item.folder}`,
        label: t(item.labelKey),
        group: t('commandPalette.groups.navigation'),
        icon: item.icon,
        keywords: `folder ${item.folder}`,
        run: () => go('/mail', { folder: item.folder }),
      })
    }

    if (session?.role === 'admin') {
      const adminRoutes: { label: string; to: string }[] = [
        { label: t('commandPalette.admin.overview'), to: '/admin' },
        { label: t('commandPalette.admin.site'), to: '/admin/site' },
        { label: t('commandPalette.admin.domains'), to: '/admin/domains' },
        { label: t('commandPalette.admin.providers'), to: '/admin/providers' },
        { label: t('commandPalette.admin.auth'), to: '/admin/auth' },
        { label: t('commandPalette.admin.users'), to: '/admin/users' },
        { label: t('commandPalette.admin.levels'), to: '/admin/levels' },
        {
          label: t('commandPalette.admin.upgradeCodes'),
          to: '/admin/upgrade-codes',
        },
        { label: t('commandPalette.admin.mailboxes'), to: '/admin/mailboxes' },
        { label: t('commandPalette.admin.storage'), to: '/admin/storage' },
        { label: t('commandPalette.admin.logs'), to: '/admin/logs' },
        { label: t('commandPalette.admin.telegram'), to: '/admin/telegram' },
      ]
      for (const item of adminRoutes) {
        result.push({
          id: `admin-${item.to}`,
          label: item.label,
          group: t('commandPalette.groups.admin'),
          icon: RiSettings3Line,
          keywords: `admin ${item.to}`,
          run: () => go(item.to),
        })
      }
    }

    const settingsRoutes: { label: string; to: string; icon: IconComponent }[] =
      [
        {
          label: t('commandPalette.settings.profile'),
          to: '/settings/profile',
          icon: RiSettings3Line,
        },
        {
          label: t('commandPalette.settings.level'),
          to: '/settings/level',
          icon: RiStarLine,
        },
        {
          label: t('commandPalette.settings.security'),
          to: '/settings/security',
          icon: RiKey2Line,
        },
        {
          label: t('commandPalette.settings.mailbox'),
          to: '/settings/mailbox',
          icon: RiMailLine,
        },
        {
          label: t('commandPalette.settings.rules'),
          to: '/settings/rules',
          icon: RiForbidLine,
        },
        {
          label: t('commandPalette.settings.spam'),
          to: '/settings/spam',
          icon: RiSpam2Line,
        },
        {
          label: t('commandPalette.settings.api'),
          to: '/settings/api',
          icon: RiKey2Line,
        },
      ]
    for (const item of settingsRoutes) {
      result.push({
        id: `settings-${item.to}`,
        label: item.label,
        group: t('commandPalette.groups.settings'),
        icon: item.icon,
        keywords: `settings ${item.to}`,
        run: () => go(item.to),
      })
    }

    for (const item of mailboxItems) {
      result.push({
        id: `mailbox-${item.id}`,
        label: item.address,
        hint:
          item.kind === 'temp'
            ? t('commandPalette.mailboxKind.temp')
            : item.kind === 'agent'
              ? t('commandPalette.mailboxKind.agent')
              : t('commandPalette.mailboxKind.permanent'),
        group: t('commandPalette.groups.mailboxes'),
        icon: RiMailLine,
        keywords: `mailbox ${item.address}`,
        run: () => go('/mail', { folder: 'inbox', mailboxId: item.id }),
      })
    }

    return result
  }, [mailboxItems, navigate, pathname, session?.role, theme, t])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const searchCommand: Command | null = q
      ? {
          id: 'search-mail',
          label: t('commandPalette.searchMail', { query: query.trim() }),
          hint: t('commandPalette.searchMailHint'),
          group: t('commandPalette.groups.search'),
          icon: RiSearchLine,
          run: () =>
            navigate({
              to: '/mail',
              search: { folder: 'inbox', q: query.trim() },
            }),
        }
      : null

    const matches = q
      ? commands.filter((command) => {
          const haystack =
            `${command.label} ${command.hint ?? ''} ${command.keywords ?? ''}`.toLowerCase()
          return haystack.includes(q)
        })
      : commands

    return [...(searchCommand ? [searchCommand] : []), ...matches].slice(0, 24)
  }, [commands, navigate, query, t])

  useEffect(() => {
    setActive(0)
  }, [query])

  // 虚拟焦点：读屏依赖 aria-activedescendant，而不是背景色
  useEffect(() => {
    const input = inputRef.current
    if (!input || !open) return
    const activeId = filtered[active]?.id
    if (activeId) {
      input.setAttribute('aria-activedescendant', `command-option-${activeId}`)
    } else {
      input.removeAttribute('aria-activedescendant')
    }
  }, [open, filtered, active])

  // 键盘移动选中项时保持可见，并让读屏知道当前项
  useEffect(() => {
    if (!open) return
    const id = filtered[active]?.id
    if (!id) return
    document
      .getElementById(`command-option-${id}`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [open, active, filtered])

  function run(command: Command | undefined) {
    if (!command) return
    setOpen(false)
    command.run()
  }

  function onInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((current) => Math.min(current + 1, filtered.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((current) => Math.max(current - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      run(filtered[active])
    }
  }

  const grouped = useMemo(() => {
    const map = new Map<string, Command[]>()
    for (const command of filtered) {
      const list = map.get(command.group) ?? []
      list.push(command)
      map.set(command.group, list)
    }
    return [...map.entries()]
  }, [filtered])

  return (
    <>
      <IconButton
        size="small"
        icon={RiCommandLine}
        aria-label={t('commandPalette.open')}
        tooltip={`${t('commandPalette.title')} (⌘K)`}
        onClick={() => setOpen(true)}
      />
      <Modal
        isOpen={open}
        onOpenChange={setOpen}
        size="lg"
        aria-label={t('commandPalette.title')}
        overlayClassName="items-start pt-[10vh] sm:pt-[12vh]"
      >
        <ModalBody className="gap-2 px-3 py-3">
          <Input
            ref={inputRef}
            aria-label={t('commandPalette.searchCommands')}
            placeholder={t('commandPalette.searchPlaceholder')}
            leadingIcon={RiSearchLine}
            value={query}
            onChange={setQuery}
            onKeyDown={onInputKeyDown}
          />
          {mailboxes.isLoading && open ? (
            <div className="flex items-center gap-2 px-2 text-caption-1-regular text-text-tertiary">
              <Spinner className="size-4" />{' '}
              {t('commandPalette.loadingMailboxes')}
            </div>
          ) : null}
          <div className="relative">
            <div
              id="command-palette-list"
              role="listbox"
              aria-label={t('commandPalette.listLabel')}
              onScroll={fade.onScroll}
              className="max-h-[55vh] overflow-y-auto overscroll-contain"
            >
              {filtered.length === 0 ? (
                <p className="px-3 py-6 text-center text-caption-1-regular text-text-tertiary">
                  {t('commandPalette.noMatch')}
                </p>
              ) : null}
              {grouped.map(([group, items]) => (
                <div key={group} className="flex flex-col gap-0.5 py-1">
                  <p className="px-3 py-1 text-caption-2-semibold tracking-wide text-text-tertiary uppercase">
                    {group}
                  </p>
                  {items.map((command) => {
                    const index = filtered.indexOf(command)
                    const Icon = command.icon
                    return (
                      <button
                        key={command.id}
                        id={`command-option-${command.id}`}
                        type="button"
                        role="option"
                        aria-selected={index === active}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => run(command)}
                        className={cx(
                          'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
                          index === active
                            ? 'bg-background-secondary-hover'
                            : 'hover:bg-background-secondary-hover',
                        )}
                      >
                        <Icon
                          className="size-4 shrink-0 text-foreground-icon-quaternary"
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-body-regular text-text-primary">
                            {command.label}
                          </span>
                          {command.hint ? (
                            <span className="block truncate text-caption-1-regular text-text-tertiary">
                              {command.hint}
                            </span>
                          ) : null}
                        </span>
                        {index === active ? (
                          <span className="shrink-0 text-caption-1-regular text-text-tertiary">
                            ↵
                          </span>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
            <ScrollFade progress={fade.progress} />
          </div>
          <div className="flex items-center justify-between border-t border-separator-border px-2 pt-2 text-caption-1-regular text-text-tertiary">
            <span>{t('commandPalette.footer')}</span>
            <span>⌘K</span>
          </div>
        </ModalBody>
      </Modal>
    </>
  )
}
