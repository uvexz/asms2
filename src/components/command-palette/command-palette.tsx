import { useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import {
  getRouteApi,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router'
import { useInfiniteQuery } from '@tanstack/react-query'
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

const FOLDER_COMMANDS: {
  label: string
  folder: string
  icon: IconComponent
}[] = [
  { label: '收件箱', folder: 'inbox', icon: RiInboxLine },
  { label: '星标', folder: 'starred', icon: RiStarLine },
  { label: '未读', folder: 'unread', icon: RiMailUnreadLine },
  { label: '已发送', folder: 'sent', icon: RiMailSendLine },
  { label: '归档', folder: 'archive', icon: RiArchiveLine },
  { label: '垃圾邮件', folder: 'spam', icon: RiSpam2Line },
  { label: '回收站', folder: 'trash', icon: RiDeleteBinLine },
]

export function CommandPalette() {
  const fade = useScrollFade()
  const navigate = useNavigate()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const { session } = rootApi.useRouteContext()
  const theme = useThemeMode()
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
      kind: 'permanent' | 'temp'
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
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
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
      label: '写信',
      hint: '打开写信窗口',
      group: '动作',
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
      label: '新建邮箱',
      hint: '主邮箱或别名邮箱',
      group: '动作',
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
      label: theme === 'dark' ? '切换到浅色模式' : '切换到深色模式',
      group: '动作',
      icon: theme === 'dark' ? RiSunLine : RiMoonLine,
      keywords: 'theme dark light 主题 深色 浅色',
      run: () => applyTheme(theme === 'dark' ? 'light' : 'dark'),
    })

    for (const item of FOLDER_COMMANDS) {
      result.push({
        id: `folder-${item.folder}`,
        label: item.label,
        group: '导航',
        icon: item.icon,
        keywords: `folder ${item.folder}`,
        run: () => go('/mail', { folder: item.folder }),
      })
    }

    if (session?.role === 'admin') {
      const adminRoutes: { label: string; to: string }[] = [
        { label: '管理概览', to: '/admin' },
        { label: '站点设置', to: '/admin/site' },
        { label: '域名管理', to: '/admin/domains' },
        { label: '发信服务', to: '/admin/providers' },
        { label: '登录设置', to: '/admin/auth' },
        { label: '用户管理', to: '/admin/users' },
        { label: '用户等级', to: '/admin/levels' },
        { label: '升级码', to: '/admin/upgrade-codes' },
        { label: '邮箱管理', to: '/admin/mailboxes' },
        { label: '附件存储', to: '/admin/storage' },
        { label: '系统日志', to: '/admin/logs' },
        { label: 'Telegram', to: '/admin/telegram' },
      ]
      for (const item of adminRoutes) {
        result.push({
          id: `admin-${item.to}`,
          label: item.label,
          group: '管理',
          icon: RiSettings3Line,
          keywords: `admin ${item.to}`,
          run: () => go(item.to),
        })
      }
    }

    const settingsRoutes: { label: string; to: string; icon: IconComponent }[] =
      [
        { label: '个人资料', to: '/settings/profile', icon: RiSettings3Line },
        { label: '用户等级', to: '/settings/level', icon: RiStarLine },
        { label: '密码与安全', to: '/settings/security', icon: RiKey2Line },
        { label: '邮箱管理', to: '/settings/mailbox', icon: RiMailLine },
        { label: '收件规则', to: '/settings/rules', icon: RiForbidLine },
        { label: '反垃圾', to: '/settings/spam', icon: RiSpam2Line },
        { label: 'API 访问', to: '/settings/api', icon: RiKey2Line },
      ]
    for (const item of settingsRoutes) {
      result.push({
        id: `settings-${item.to}`,
        label: item.label,
        group: '设置',
        icon: item.icon,
        keywords: `settings ${item.to}`,
        run: () => go(item.to),
      })
    }

    for (const item of mailboxItems) {
      result.push({
        id: `mailbox-${item.id}`,
        label: item.address,
        hint: item.kind === 'temp' ? '别名邮箱' : '主邮箱',
        group: '邮箱',
        icon: RiMailLine,
        keywords: `mailbox ${item.address}`,
        run: () => go('/mail', { folder: 'inbox', mailboxId: item.id }),
      })
    }

    return result
  }, [mailboxItems, navigate, pathname, session?.role, theme])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const searchCommand: Command | null = q
      ? {
          id: 'search-mail',
          label: `在邮件中搜索 “${query.trim()}”`,
          hint: '主题、发件人与正文',
          group: '搜索',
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
  }, [commands, navigate, query])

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
        aria-label="打开命令面板"
        title="命令面板（⌘K）"
        onClick={() => setOpen(true)}
      />
      <Modal
        isOpen={open}
        onOpenChange={setOpen}
        size="lg"
        aria-label="命令面板"
        overlayClassName="items-start pt-[10vh] sm:pt-[12vh]"
      >
        <ModalBody className="gap-2 px-3 py-3">
          <Input
            ref={inputRef}
            aria-label="搜索命令"
            placeholder="输入命令、邮箱或邮件关键词…"
            leadingIcon={RiSearchLine}
            value={query}
            onChange={setQuery}
            onKeyDown={onInputKeyDown}
          />
          {mailboxes.isLoading && open ? (
            <div className="flex items-center gap-2 px-2 text-caption-1-regular text-text-tertiary">
              <Spinner className="size-4" /> 正在读取邮箱…
            </div>
          ) : null}
          <div className="relative">
            <div
              id="command-palette-list"
              role="listbox"
              aria-label="命令"
              onScroll={fade.onScroll}
              className="max-h-[55vh] overflow-y-auto overscroll-contain"
            >
              {filtered.length === 0 ? (
                <p className="px-3 py-6 text-center text-caption-1-regular text-text-tertiary">
                  没有匹配的命令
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
            <span>↑↓ 选择 · ↵ 执行 · Esc 关闭</span>
            <span>⌘K</span>
          </div>
        </ModalBody>
      </Modal>
    </>
  )
}
