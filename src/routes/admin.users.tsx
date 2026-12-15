import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RiArrowDownSLine,
  RiHistoryLine,
  RiLogoutCircleRLine,
  RiSaveLine,
  RiSearchLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import type { ChipColor } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { Select, SelectItem } from '#/components/base/select/select'
import { Switch } from '#/components/base/switch/switch'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { Pagination } from '#/components/application/ui/pagination'
import { PageSection } from '#/components/admin/ui'
import { UserLogDrawer } from '#/components/admin/user-log-drawer'
import {
  adminListLevelsFn,
  adminListUsersFn,
  adminRevokeUserSessionsFn,
  adminUpdateUserFn,
} from '#/server/fns/admin'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { cx } from '#/utils/cx'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'

export const Route = createFileRoute('/admin/users')({
  head: pageHead('admin:usersAdmin.pageTitle'),
  component: AdminUsers,
})

const PAGE_SIZE = 50

type LoginMethodKind = 'email' | 'google' | 'github' | 'oidc'

interface LoginMethod {
  providerId: string
  label: string
  kind: LoginMethodKind
}

/** 登录来源一眼可辨：本站密码用中性色，OAuth 品牌蓝色，通用 OIDC 紫色 */
const METHOD_CHIP_COLOR: Record<LoginMethodKind, ChipColor> = {
  email: 'neutral',
  google: 'blue',
  github: 'blue',
  oidc: 'purple',
}

interface LogUser {
  id: string
  name: string
  email: string
  levelName?: string
}

interface UserRow {
  id: string
  name: string
  email: string
  role: string | null
  banned: boolean | null
  mailboxLimit: number | null
  sendLimit: number | null
  levelId: string | null
  createdAt: number
  lastActiveAt: number | null
  mailboxCount: number
  passkeyCount: number
  loginMethods: LoginMethod[]
}

function AdminUsers() {
  const { t } = useTranslation('admin')
  const queryClient = useQueryClient()
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [logUser, setLogUser] = useState<LogUser | null>(null)

  const query = useQuery({
    queryKey: queryKeys.admin.users.list(search, offset),
    queryFn: async () =>
      unwrap(
        await adminListUsersFn({
          data: { q: search || undefined, limit: PAGE_SIZE, offset },
        }),
      ),
    staleTime: 5_000,
  })

  const levels = useQuery({
    queryKey: queryKeys.admin.levels,
    queryFn: async () => unwrap(await adminListLevelsFn()),
    staleTime: 30_000,
  })
  const levelOptions = (levels.data ?? []).map((item) => ({
    id: item.id,
    name: item.name,
    isDefault: item.isDefault,
  }))

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.users.all })
  }

  function submitSearch() {
    setOffset(0)
    setSearch(q)
  }

  const rows = query.data?.rows ?? []

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title={t('usersAdmin.title')}
        description={t('usersAdmin.description')}
        actions={
          <div className="flex items-end gap-2">
            <Input
              aria-label={t('usersAdmin.searchAria')}
              placeholder={t('usersAdmin.searchPlaceholder')}
              leadingIcon={RiSearchLine}
              value={q}
              onChange={setQ}
            />
            <Button variant="secondary" size="small" onClick={submitSearch}>
              {t('usersAdmin.search')}
            </Button>
          </div>
        }
      >
        {query.isLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="size-5" />
          </div>
        ) : null}

        {query.isError ? (
          <ErrorState
            error={query.error}
            title={t('usersAdmin.loadFailed')}
            onRetry={() => void query.refetch()}
          />
        ) : null}

        {!query.isLoading && !query.isError && rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border-button-default p-4 text-center text-caption-1-regular text-text-tertiary">
            {search ? t('usersAdmin.noMatch') : t('usersAdmin.empty')}
          </p>
        ) : null}

        <div className="flex flex-col gap-3">
          {rows.map((row: UserRow) => (
            <UserCard
              key={row.id}
              row={row}
              levelOptions={levelOptions}
              onSaved={() => void refresh()}
              onOpenLog={setLogUser}
            />
          ))}
        </div>

        {rows.length > 0 ? (
          <Pagination
            offset={offset}
            pageSize={PAGE_SIZE}
            count={rows.length}
            hasMore={query.data?.hasMore}
            onChange={setOffset}
            unit={t('usersAdmin.unit')}
          />
        ) : null}
      </PageSection>

      <UserLogDrawer
        user={logUser}
        isOpen={logUser !== null}
        onClose={() => setLogUser(null)}
      />
    </div>
  )
}

function UserCard({
  row,
  levelOptions,
  onSaved,
  onOpenLog,
}: {
  row: UserRow
  levelOptions: { id: string; name: string; isDefault: boolean }[]
  onSaved: () => void
  onOpenLog: (user: LogUser) => void
}) {
  const { t, i18n } = useTranslation('admin')
  const [role, setRole] = useState(row.role === 'admin' ? 'admin' : 'user')
  const [banned, setBanned] = useState(Boolean(row.banned))
  const [mailboxLimit, setMailboxLimit] = useState(
    row.mailboxLimit === null ? '' : String(row.mailboxLimit),
  )
  const [sendLimit, setSendLimit] = useState(
    row.sendLimit === null ? '' : String(row.sendLimit),
  )
  const [levelId, setLevelId] = useState<string>(row.levelId ?? '')
  const [saving, setSaving] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const [expanded, setExpanded] = useState(false)

  // 查询刷新后表单要跟着同步，否则会一直显示挂载时的旧值
  useEffect(() => {
    setRole(row.role === 'admin' ? 'admin' : 'user')
    setBanned(Boolean(row.banned))
    setMailboxLimit(row.mailboxLimit === null ? '' : String(row.mailboxLimit))
    setSendLimit(row.sendLimit === null ? '' : String(row.sendLimit))
    setLevelId(row.levelId ?? '')
  }, [
    row.id,
    row.role,
    row.banned,
    row.mailboxLimit,
    row.sendLimit,
    row.levelId,
  ])

  const defaultLevel = levelOptions.find((item) => item.isDefault)
  const currentLevel = levelOptions.find((item) => item.id === row.levelId)
  const levelLabel =
    currentLevel?.name ??
    (defaultLevel
      ? t('usersAdmin.levelDefault', { name: defaultLevel.name })
      : t('usersAdmin.noLevel'))
  const panelId = `user-panel-${row.id}`

  async function save() {
    setSaving(true)
    try {
      const result = await adminUpdateUserFn({
        data: {
          id: row.id,
          role: role as 'user' | 'admin',
          banned,
          mailboxLimit: mailboxLimit === '' ? null : Number(mailboxLimit),
          sendLimit: sendLimit === '' ? null : Number(sendLimit),
          levelId: levelId === '' ? null : levelId,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(t('usersAdmin.updated'))
      onSaved()
    } catch {
      toast.error(t('usersAdmin.saveFailedNetwork'))
    } finally {
      setSaving(false)
    }
  }

  async function revokeSessions() {
    if (revoking) return
    setRevoking(true)
    try {
      const result = await adminRevokeUserSessionsFn({ data: { id: row.id } })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(
        result.data.revoked > 0
          ? t('usersAdmin.revokeSome', { count: result.data.revoked })
          : t('usersAdmin.revokeNone'),
      )
    } catch {
      toast.error(t('usersAdmin.revokeFailed'))
    } finally {
      setRevoking(false)
    }
  }

  return (
    <div className="rounded-2xl border border-border-button-default p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-start gap-3 rounded-xl text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-background-secondary-default text-foreground-icon-secondary">
            <RiArrowDownSLine
              className={cx(
                'size-4 transition-transform duration-200',
                expanded && 'rotate-180',
              )}
              aria-hidden
            />
          </span>
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 truncate text-body-medium text-text-primary">
                {row.name}
              </span>
              {role === 'admin' ? (
                <Chip color="blue">{t('usersAdmin.admin')}</Chip>
              ) : null}
              {banned ? (
                <Chip color="rose">{t('usersAdmin.banned')}</Chip>
              ) : null}
              <Chip color="purple">{levelLabel}</Chip>
              <Chip color="gray">
                {t('usersAdmin.mailboxCount', { count: row.mailboxCount })}
              </Chip>
            </span>
            <span
              className="block truncate text-caption-1-regular text-text-tertiary"
              dir="ltr"
            >
              {row.email}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption-2-regular text-text-tertiary">
              <span>
                {t('usersAdmin.registeredAt', {
                  time: formatDateTime(row.createdAt, i18n.language),
                })}
              </span>
              <span>
                {t('usersAdmin.lastActive', {
                  time: row.lastActiveAt
                    ? formatDateTime(row.lastActiveAt, i18n.language)
                    : '—',
                })}
              </span>
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="small"
            variant="ghost"
            leadingIcon={RiHistoryLine}
            onClick={() =>
              onOpenLog({
                id: row.id,
                name: row.name,
                email: row.email,
                levelName: currentLevel?.name,
              })
            }
            title={t('usersAdmin.viewLogTitle')}
          >
            {t('usersAdmin.log')}
          </Button>
          <Button
            size="small"
            variant="secondary"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            aria-controls={panelId}
          >
            {expanded ? t('usersAdmin.collapse') : t('usersAdmin.expand')}
          </Button>
        </div>
      </div>

      {expanded ? (
        <div
          id={panelId}
          className="mt-4 flex flex-col gap-4 border-t border-separator-border pt-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-caption-1-regular text-text-tertiary">
                {t('usersAdmin.loginSource')}
              </span>
              {row.loginMethods.length === 0 ? (
                <span className="text-caption-1-regular text-text-tertiary">
                  —
                </span>
              ) : (
                row.loginMethods.map((method) => (
                  <Chip
                    key={method.providerId}
                    variant="caption"
                    color={METHOD_CHIP_COLOR[method.kind]}
                  >
                    {method.label}
                  </Chip>
                ))
              )}
              {row.passkeyCount > 0 ? (
                <Chip variant="caption" color="cyan">
                  {t('usersAdmin.passkey')}
                  {row.passkeyCount > 1 ? ` ×${row.passkeyCount}` : ''}
                </Chip>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-caption-1-regular text-text-secondary">
                {t('usersAdmin.ban')}
                <Switch isSelected={banned} onChange={setBanned} />
              </label>
              <Button
                size="small"
                variant="ghost"
                leadingIcon={RiLogoutCircleRLine}
                onClick={() => void revokeSessions()}
                disabled={revoking}
                title={t('usersAdmin.revokeTitle')}
              >
                {revoking ? t('usersAdmin.processing') : t('usersAdmin.revoke')}
              </Button>
              <Button
                size="small"
                variant="secondary"
                leadingIcon={RiSaveLine}
                onClick={save}
                disabled={saving}
              >
                {saving ? t('usersAdmin.saving') : t('usersAdmin.save')}
              </Button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select
              label={t('usersAdmin.role')}
              selectedKey={role}
              onSelectionChange={(key) => setRole(String(key))}
            >
              <SelectItem id="user">{t('usersAdmin.user')}</SelectItem>
              <SelectItem id="admin">{t('usersAdmin.admin')}</SelectItem>
            </Select>
            <Select
              label={t('usersAdmin.level')}
              selectedKey={levelId || 'none'}
              onSelectionChange={(key) =>
                setLevelId(key === 'none' ? '' : String(key))
              }
            >
              <SelectItem id="none">
                {defaultLevel
                  ? t('usersAdmin.followDefault', { name: defaultLevel.name })
                  : t('usersAdmin.unassigned')}
              </SelectItem>
              {levelOptions.map((item) => (
                <SelectItem key={item.id} id={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </Select>
            <Input
              label={t('usersAdmin.mailboxOverride')}
              type="number"
              placeholder={t('usersAdmin.followLevel')}
              value={mailboxLimit}
              onChange={setMailboxLimit}
            />
            <Input
              label={t('usersAdmin.sendOverride')}
              type="number"
              placeholder={t('usersAdmin.followLevel')}
              value={sendLimit}
              onChange={setSendLimit}
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}
