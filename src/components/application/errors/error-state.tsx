import type { ErrorComponentProps } from '@tanstack/react-router'
import { RiErrorWarningLine, RiRefreshLine } from '@remixicon/react'
import { useTranslation } from 'react-i18next'

import { Button, ButtonLink } from '#/components/base/buttons/button'
import { cx } from '#/utils/cx'
import { isNotFoundError, isUnauthorizedError } from '#/lib/query-error'
import { localizeError } from '#/i18n/errors'

interface ErrorStateProps {
  error: unknown
  onRetry?: () => void
  title?: string
  compact?: boolean
  className?: string
}

/**
 * 查询失败时统一展示：区分「未登录 / 不存在 / 其它故障」，
 * 并提供重试入口，避免把错误渲染成空数据。
 */
export function ErrorState({
  error,
  onRetry,
  title,
  compact = false,
  className,
}: ErrorStateProps) {
  const { t } = useTranslation()
  const unauthorized = isUnauthorizedError(error)
  const notFound = isNotFoundError(error)
  const heading = unauthorized
    ? t('errorsUi.sessionExpired')
    : notFound
      ? t('errorsUi.contentMissing')
      : (title ?? t('errorsUi.loadFailed'))
  const message = unauthorized
    ? t('errorsUi.sessionExpiredHint')
    : notFound
      ? t('errorsUi.contentMissingHint')
      : localizeError(t, error)

  return (
    <div
      role="alert"
      className={cx(
        'flex flex-col items-center justify-center gap-3 text-center',
        compact ? 'px-4 py-8' : 'px-6 py-16',
        className,
      )}
    >
      <RiErrorWarningLine
        className="size-8 text-foreground-icon-quaternary"
        aria-hidden
      />
      <p className="text-body-medium text-text-primary">{heading}</p>
      <p className="max-w-sm text-caption-1-regular text-text-secondary">
        {message}
      </p>
      <div className="mt-1 flex items-center gap-2">
        {unauthorized ? (
          <ButtonLink href="/login" size="small">
            {t('errorsUi.goSignIn')}
          </ButtonLink>
        ) : null}
        {onRetry ? (
          <Button
            size="small"
            variant="secondary"
            leadingIcon={RiRefreshLine}
            onClick={onRetry}
          >
            {t('actions.retry')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** 路由级错误边界：挂在 errorComponent 上 */
export function RouteErrorState({ error, reset }: ErrorComponentProps) {
  const { t } = useTranslation()
  const unauthorized = isUnauthorizedError(error)
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center bg-background-full px-6">
      <div className="w-full max-w-md rounded-3xl border border-border-button-default bg-background-primary-default">
        <ErrorState
          error={error}
          title={t('errorsUi.pageLoadFailed')}
          onRetry={unauthorized ? undefined : reset}
        />
      </div>
    </div>
  )
}
