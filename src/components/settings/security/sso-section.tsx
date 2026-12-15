import { useEffect, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import { useNavigate, getRouteApi } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RiGithubLine,
  RiGoogleLine,
  RiLinkM,
  RiMailLine,
  RiRefreshLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { PageSection } from '#/components/application/ui/page-section'
import { authClient } from '#/lib/auth-client'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { listSsoAccountsFn, unlinkSsoAccountFn } from '#/server/fns/account'
import { localizeError } from '#/i18n/errors'
import type { TranslationKey } from '#/i18n/types'

const routeApi = getRouteApi('/settings/security')

/* ------------------------------------------------------------- third-party sso */

type SsoKind = 'email' | 'google' | 'github' | 'oidc'

interface SsoAccount {
  id: string
  providerId: string
  label: string
  kind: SsoKind
  linkedAt: number
  enabled: boolean
  removable: boolean
}

const SSO_ICONS: Record<SsoKind, ComponentType<{ className?: string }>> = {
  email: RiMailLine,
  google: RiGoogleLine,
  github: RiGithubLine,
  oidc: RiLinkM,
}

/** OAuth 回调失败时 better-auth 会带 `?error=<code>` 回到本页 */
const SSO_ERROR_KEYS: Partial<Record<string, TranslationKey<'settings'>>> = {
  email_does_not_match: 'security.ssoEmailMismatch',
  account_already_linked_to_different_user: 'security.ssoAlreadyLinked',
  unable_to_link_account: 'security.ssoUnableToLink',
  oauth_provider_not_found: 'security.ssoProviderDisabled',
  state_not_found: 'security.ssoStateNotFound',
  access_denied: 'security.ssoAccessDenied',
}

export function SsoSection() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { t, i18n } = useTranslation('settings')
  const search = routeApi.useSearch()

  const query = useQuery({
    queryKey: queryKeys.ssoAccounts,
    queryFn: async () => unwrap(await listSsoAccountsFn()),
    staleTime: 20_000,
  })

  const [busy, setBusy] = useState<string | null>(null)
  const [unlinking, setUnlinking] = useState<SsoAccount | null>(null)
  // 同一次回调只提示一遍（清查询串前可能有多次渲染）
  const handled = useRef<string | null>(null)

  useEffect(() => {
    const key = search.error
      ? `error:${search.error}`
      : search.linked
        ? `linked:${search.linked}`
        : null
    if (!key || handled.current === key) return
    handled.current = key
    if (search.error) {
      const errorKey = SSO_ERROR_KEYS[search.error]
      toast.error(
        errorKey
          ? t(errorKey)
          : t('security.ssoLinkFailed', { error: search.error }),
      )
    } else {
      toast.success(t('security.ssoLinked'))
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.ssoAccounts })
    // 清掉查询串，避免刷新页面时重复提示
    void navigate({
      to: '/settings/security',
      search: { linked: undefined, error: undefined },
      replace: true,
    })
  }, [search.linked, search.error, navigate, queryClient])

  async function bind(providerId: string) {
    if (busy) return
    setBusy(providerId)
    try {
      const { error } = await authClient.linkSocial({
        provider: providerId,
        callbackURL: `/settings/security?linked=${encodeURIComponent(providerId)}`,
        errorCallbackURL: '/settings/security',
      })
      // 成功时浏览器已经跳去目标平台，这里只处理没能发起授权的情况
      if (error) toast.error(t('security.ssoLinkStartFailed'))
    } catch {
      toast.error(t('security.ssoLinkStartNetwork'))
    } finally {
      setBusy(null)
    }
  }

  async function unlink(row: SsoAccount) {
    const result = await unlinkSsoAccountFn({ data: { accountId: row.id } })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('security.ssoUnlinked'))
    setUnlinking(null)
    await query.refetch()
  }

  const accounts = query.data?.accounts ?? []
  const bindable = query.data?.bindable ?? []

  return (
    <PageSection
      title={t('security.ssoTitle')}
      description={t('security.ssoDescription')}
      actions={
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiRefreshLine}
          onClick={() => void query.refetch()}
        >
          {t('security.ssoRefresh')}
        </Button>
      }
    >
      {query.isLoading ? (
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> {t('security.loading')}
        </div>
      ) : null}

      {query.isError ? (
        <ErrorState
          compact
          title={t('security.ssoLoadFailed')}
          error={query.error}
          onRetry={() => void query.refetch()}
          className="py-4"
        />
      ) : null}

      {query.data ? (
        <div className="flex flex-col gap-2">
          {accounts.length === 0 ? (
            <p className="text-caption-1-regular text-text-tertiary">
              {t('security.ssoEmpty')}
            </p>
          ) : null}

          {accounts.map((row) => {
            const Icon = SSO_ICONS[row.kind]
            return (
              <div
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Icon
                    className="size-4 shrink-0 text-foreground-icon-primary"
                    aria-hidden
                  />
                  <span className="truncate text-body-medium text-text-primary">
                    {row.label}
                  </span>
                  {row.kind === 'email' ? (
                    <Chip color="gray">{t('security.ssoSite')}</Chip>
                  ) : null}
                  {!row.enabled ? (
                    <Chip color="yellow">{t('security.ssoDisabled')}</Chip>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-caption-1-regular text-text-tertiary">
                    {t('security.ssoBoundOn', {
                      date: new Date(row.linkedAt).toLocaleDateString(
                        i18n.language,
                      ),
                    })}
                  </span>
                  {row.kind === 'email' ? null : row.removable ? (
                    <Button
                      size="small"
                      variant="ghost"
                      onClick={() => setUnlinking(row)}
                    >
                      {t('security.ssoUnlink')}
                    </Button>
                  ) : (
                    <span className="text-caption-1-regular text-text-tertiary">
                      {t('security.ssoKeepOne')}
                    </span>
                  )}
                </div>
              </div>
            )
          })}

          {bindable.length > 0 ? (
            <div className="mt-2 flex flex-col gap-2">
              <p className="text-caption-1-semibold text-text-secondary">
                {t('security.ssoBindable')}
              </p>{' '}
              {bindable.map((option) => {
                const Icon = SSO_ICONS[option.kind]
                return (
                  <div
                    key={option.providerId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border-button-default px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Icon
                        className="size-4 shrink-0 text-foreground-icon-tertiary"
                        aria-hidden
                      />
                      <span className="truncate text-body-medium text-text-secondary">
                        {option.label}
                      </span>
                      {option.kind === 'oidc' ? (
                        <code
                          className="font-mono text-caption-1-regular text-text-tertiary"
                          dir="ltr"
                        >
                          {option.providerId}
                        </code>
                      ) : null}
                    </div>
                    <Button
                      size="small"
                      variant="secondary"
                      leadingIcon={RiLinkM}
                      onClick={() => void bind(option.providerId)}
                      disabled={busy === option.providerId}
                    >
                      {busy === option.providerId
                        ? t('security.ssoLinking')
                        : t('security.ssoBind')}
                    </Button>
                  </div>
                )
              })}
            </div>
          ) : null}

          {bindable.length === 0 &&
          !accounts.some((row) => row.kind !== 'email') ? (
            <p className="text-caption-1-regular text-text-tertiary">
              {t('security.ssoNone')}
            </p>
          ) : null}

          {accounts.some((row) => row.kind !== 'email') ? (
            <p className="mt-1 text-caption-1-regular text-text-tertiary">
              {t('security.ssoUnlinkHint')}
            </p>
          ) : null}
        </div>
      ) : null}

      <AlertDialog
        isOpen={Boolean(unlinking)}
        onOpenChange={(open) => {
          if (!open) setUnlinking(null)
        }}
        title={t('security.ssoUnlinkTitle')}
        description={
          unlinking
            ? t('security.ssoUnlinkConfirm', { label: unlinking.label })
            : ''
        }
        confirmLabel={t('security.ssoUnlink')}
        cancelLabel={t('security.ssoCancel')}
        pendingLabel={t('security.ssoUnlinking')}
        onConfirm={async () => {
          if (unlinking) await unlink(unlinking)
        }}
      />
    </PageSection>
  )
}
